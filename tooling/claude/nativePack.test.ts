import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { hash } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { readPackSource } from "../files/readPackSource.ts";
import { reviewerPath } from "../pack/assembleClaudePack.ts";
import { assemblePack } from "../pack/assemblePack.ts";
import { claudeReaderTarget } from "../pack/claudeCommittedReader.ts";
import { Provenance } from "../pack/Provenance.ts";
import { takeSnapshot } from "../selection/testing/disposableFolder.ts";
import {
  createHistory,
  type History,
} from "../selection/testing/history/createHistory.ts";

const skillPath = "claude/.claude/skills/review-change/SKILL.md";
const readerPath = `claude/${claudeReaderTarget}`;
const policyPath = "docs/old-ranking.md";
const headRef = "refs/heads/pinned-clips";

test("the native package carries the review rules and references and pins every file", async () => {
  const read = await readPackSource(process.cwd());
  assert.equal(read.kind, "read");
  const pack = assemblePack(read.source);
  assert.equal(pack.kind, "assembled");
  const [manifest, ...files] = pack.files;
  assert.ok(manifest);
  const provenance = Provenance.parse(JSON.parse(manifest.content));
  assert.deepEqual(
    provenance.files,
    files.map(({ path, content }) => ({
      path,
      sha256: hash("sha256", content),
    })),
  );
  const byPath = new Map(files.map(({ path, content }) => [path, content]));
  assert.ok(
    !files.some(({ path }) => path.startsWith("claude/.claude/agents/")),
  );
  for (const { path, content } of files.filter(({ path }) =>
    path.startsWith("skills/review-change/"),
  )) {
    const native = byPath.get(`claude/.claude/${path}`);
    if (path.endsWith("/SKILL.md")) {
      assert.match(
        native ?? "",
        /## Claude Code manual review of explicit commits/u,
      );
      assert.ok(
        native?.endsWith(
          content.slice(content.indexOf("# Review a supplied change")),
        ),
      );
    } else {
      assert.equal(native, content);
    }
  }
  const reader = byPath.get(readerPath);
  assert.ok(reader);
  assert.ok(byPath.get(skillPath)?.includes(hash("sha256", reader)));
  assert.equal(byPath.has(claudeReaderTarget), false);
  assert.equal(
    files.some(
      ({ path }) =>
        path.startsWith("codex/") && path.endsWith("read-commits.sh"),
    ),
    false,
  );
  assert.match(
    byPath.get(reviewerPath) ?? "",
    /^tools: Read, Grep, Glob\nskills:\n {2}- review-change$/m,
  );
});

test("the installed reader takes policy from the base and excludes local text", async () => {
  await using history = await createHistory({ kind: "commit", format: "sha1" });
  history.checkOutFiles("pinned");
  await writeFile(join(history.folder, policyPath), "LOCAL POLICY TEXT");
  const command = await makeReader(history.folder, [
    history.ids.split,
    headRef,
    `policy:${policyPath}`,
  ]);
  const before = await takeSnapshot(history.folder);

  const result = runReader(command, history.folder);

  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  assert.ok(result.stdout.includes(`Head ${headRef} = ${history.ids.pinned}`));
  assert.ok(
    result.stdout.includes(
      `Approved base policy at ${history.ids.split} (${policyPath})\nNewest clips come first.`,
    ),
  );
  assert.match(result.stdout, /src\/pinned.sql/u);
  assert.doesNotMatch(result.stdout, /LOCAL POLICY TEXT/u);
  assertReceiptDigest(result.stdout);
  assert.deepEqual(await takeSnapshot(history.folder), before);
});

test("the installed reader withholds all evidence when required policy is missing", async () => {
  await using history = await createHistory({ kind: "commit", format: "sha1" });
  const command = await makeReader(history.folder, [
    history.ids.pinned,
    headRef,
    `policy:${policyPath}`,
  ]);

  const result = runReader(command, history.folder);

  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /Approved base policy is missing/u);
  assert.equal(result.stdout, "");
});

test("the installed reader preserves exact policy and support file endings", async () => {
  await using history = await createHistory({ kind: "commit", format: "sha1" });
  const files = {
    "empty.md": "",
    "no-final_1.md": "café.",
    "one-final.md": "café.\n",
    "several-final.md": "café.\nEnd file content\n\n\n",
  };
  const revision = await addEvidenceFiles(history, files);
  await history.point(headRef, { id: revision });
  const paths = Object.keys(files);
  const command = await makeReader(history.folder, [
    revision,
    "HEAD",
    ...paths.map((path) => `policy:${path}`),
    ...paths.map((path) => `support:${path}`),
  ]);

  const result = runReader(command, history.folder);

  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  const sections = ["Approved base policy", "Supporting head evidence"]
    .flatMap((label) =>
      Object.entries(files).map(
        ([path, content]) =>
          `File content bytes: ${Buffer.byteLength(content)}\n${label} at ${revision} (${path})\n${content}\nEnd file content\n`,
      ),
    )
    .join("\n");
  assert.ok(result.stdout.includes(`${sections}Evidence SHA-256 `));
  assertReceiptDigest(result.stdout);
});

test("the installed reader counts trailing line feeds in its byte limits", async () => {
  await using history = await createHistory({ kind: "commit", format: "sha1" });
  const revision = await addEvidenceFiles(history, {
    "at-limit.md": `${"é".repeat(4_999)}\n\n`,
    "over-limit.md": `${"é".repeat(4_999)}\n\n\n`,
    "support.md": "\n".repeat(4_000),
  });
  const baseArgs = [revision, revision];
  const allowed = await makeReader(history.folder, [
    ...baseArgs,
    "policy:at-limit.md",
  ]);
  const tooLarge = await makeReader(history.folder, [
    ...baseArgs,
    "policy:over-limit.md",
  ]);
  const tooLargeTogether = await makeReader(history.folder, [
    ...baseArgs,
    "policy:at-limit.md",
    "support:support.md",
  ]);

  const atLimit = runReader(allowed, history.folder);
  const overLimit = runReader(tooLarge, history.folder);
  const overCombined = runReader(tooLargeTogether, history.folder);

  assert.equal(atLimit.status, 0, atLimit.stderr);
  assert.match(atLimit.stdout, /File content bytes: 10000/u);
  assertReceiptDigest(atLimit.stdout);
  assert.equal(overLimit.status, 1, overLimit.stderr);
  assert.match(overLimit.stderr, /exceeds the size limit/u);
  assert.equal(overLimit.stdout, "");
  assert.equal(overCombined.status, 1, overCombined.stderr);
  assert.match(
    overCombined.stderr,
    /Combined evidence exceeds the size limit/u,
  );
  assert.equal(overCombined.stdout, "");
});

test("each fresh call checks the installed bytes and reads the selected ref again", async () => {
  await using history = await createHistory({ kind: "commit", format: "sha1" });
  const command = await makeReader(history.folder, [
    history.ids.split,
    headRef,
  ]);
  const reader = join(history.folder, claudeReaderTarget);

  const first = runReader(command, history.folder);
  await history.point(headRef, { id: history.ids.split });
  const moved = runReader(command, history.folder);

  assert.equal(first.status, 0, first.stderr);
  assert.equal(moved.status, 0, moved.stderr);
  assertReceiptDigest(first.stdout);
  assertReceiptDigest(moved.stdout);
  assert.notEqual(first.stdout, moved.stdout);

  const approved = await readFile(reader);
  await writeFile(reader, Buffer.concat([approved, Buffer.from([0])]));
  const altered = runReader(command, history.folder);

  assert.equal(altered.status, 1, altered.stderr);
  assert.match(
    altered.stderr,
    /Installed reader differs from the approved bytes/u,
  );
  assert.equal(altered.stdout, "");

  await unlink(reader);
  const missing = runReader(command, history.folder);

  assert.equal(missing.status, 1, missing.stderr);
  assert.match(missing.stderr, /Installed reader missing/u);
  assert.equal(missing.stdout, "");

  await writeFile(reader, approved);
  const restored = runReader(command, history.folder);

  assert.equal(restored.status, 0, restored.stderr);
  assert.equal(restored.stdout, moved.stdout);
});

function assertReceiptDigest(output: string) {
  const footer = output.lastIndexOf("Evidence SHA-256 ");
  assert.ok(footer > 0);
  assert.equal(
    output.slice(footer),
    `Evidence SHA-256 ${hash("sha256", output.slice(0, footer))}\n`,
  );
}

async function addEvidenceFiles(
  history: History,
  files: Record<string, string>,
) {
  const entries = await Promise.all(
    Object.entries(files).map(async ([path, content]) => ({
      name: Buffer.from(path),
      mode: "100644",
      id: await history.addBlob(content),
    })),
  );

  return history.addCommit(
    entries.toSorted((left, right) => left.name.compare(right.name)),
  );
}

async function makeReader(project: string, args: readonly string[]) {
  const read = await readPackSource(process.cwd());
  assert.equal(read.kind, "read");
  const pack = assemblePack(read.source);
  assert.equal(pack.kind, "assembled");
  const skill = pack.files.find(({ path }) => path === skillPath);
  const template = skill?.content
    .split("```bash\n")
    .at(1)
    ?.split("\n```")
    .at(0);
  assert.ok(template);
  const target = join(project, claudeReaderTarget);
  const reader = pack.files.find(({ path }) => path === readerPath);
  assert.ok(reader);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, reader.content);
  const argumentTemplate = "-- 'BASE' 'HEAD'";
  assert.ok(template.includes(argumentTemplate));

  return template.replace(
    argumentTemplate,
    `-- ${args.map((arg) => `'${arg}'`).join(" ")}`,
  );
}

function runReader(command: string, cwd: string) {
  return spawnSync("bash", ["-c", command], {
    cwd,
    encoding: "utf8",
    timeout: 15_000,
  });
}

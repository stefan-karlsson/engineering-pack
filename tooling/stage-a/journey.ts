import assert from "node:assert/strict";
import { hash } from "node:crypto";
import {
  lstat,
  mkdir,
  readdir,
  readFile,
  readlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { readPackSource } from "../files/readPackSource.ts";
import { writePack } from "../files/writePack.ts";
import { assemblePack } from "../pack/assemblePack.ts";
import { claudeReaderTarget } from "../pack/claudeCommittedReader.ts";
import { Provenance } from "../pack/Provenance.ts";
import { parseSkillFile } from "../pack/parseSkillFile.ts";
import { type ApprovedSkill, observe, run } from "./observe.ts";

const work = "/work";
const sourcePath = "/project";
const skillFolder = "skills/review-change";
const reference = "references/example-reviews.md";
const retained = "review-notes.txt";
const savedNotes = "Invented review notes kept outside skill discovery.\n";
const stop = ".codex/review-change.sh";
const proofRole = ".claude/agents/code-reviewer.md";
const range = ["1".repeat(40), "2".repeat(40)];
const ownership = "engineering-pack.lock.json";
const nextVersion = "1.0.0-stage-a";

await verifyEnvelope();
const { stdout: versionOutput } = await run("/opt/cli/codex", ["--version"]);
const codexVersion = versionOutput.trim();
assert.equal(codexVersion, "codex-cli 0.174.0");
console.log(JSON.stringify({ node: process.version, codex: codexVersion }));

const original = await readPackSource(sourcePath);
assert.equal(original.kind, "read");
const first = assemblePack(original.source);
assert.equal(first.kind, "assembled");
const initial = await describeBuild(join(sourcePath, "dist"));
for (const { path, content } of first.files) {
  assert.deepEqual(
    await readFile(join(initial.folder, path)),
    Buffer.from(content),
    path,
  );
}

const updated = assemblePack({
  ...original.source,
  version: nextVersion,
  skillFiles: original.source.skillFiles.map(({ path, content }) => ({
    path,
    content: `${content.trimEnd()}\n\nDisposable fixture revision ${nextVersion}.\n`,
  })),
});
assert.equal(updated.kind, "assembled");
await writePack(join(work, "next"), updated.files);
const next = await describeBuild(join(work, "next"));
assert.notEqual(initial.pin, next.pin);

const alpha = await createProject("alpha");
const beta = await createProject("beta");
await install(alpha, initial);
await install(beta, initial);
await trace("installed", alpha, initial);
await trace("second-checkout", beta, initial);

await install(alpha, next);
// The old pin must be refused even though the new ownership record is valid.
const stale = await runDistribution("verify", alpha, initial).then(
  () => assert.fail("Accepted stale pack evidence."),
  (error: unknown) => {
    assert.ok(error instanceof Error && "code" in error && error.code === 1);
    assert.ok("stderr" in error && typeof error.stderr === "string");
    assert.match(error.stderr, /differs from the approved build/u);
    return { exitCode: error.code, detail: error.stderr.trim() };
  },
);
record("stale-pack-pin", alpha, next, {
  route: "distribution-verify",
  refusedApproval: approval(initial),
  outcome: stale,
});
await trace("updated-and-restarted", alpha, next);
await trace("second-checkout-still-pinned", beta, initial);

for (const scenario of ["natural-review", "summary"] as const) {
  const clients = await observe({
    project: alpha,
    codexVersion,
    skill: next.skill,
    claudeBody: next.claudeBody,
    scenario,
  });
  record(scenario, alpha, next, { route: "native-scripted-delivery", clients });
}

await runDistribution("remove", alpha, next);
const afterRemoval = await observe({
  project: alpha,
  codexVersion,
  skill: next.skill,
  claudeBody: next.claudeBody,
  scenario: "absent",
});
const absent = [...nativePaths(), ownership, proofRole];
for (const path of absent) {
  await assert.rejects(lstat(join(alpha, path)), { code: "ENOENT" });
}
record("removed-and-restarted", alpha, next, {
  route: "native-scripted-discovery",
  installation: "removed",
  absentPaths: absent,
  notes: await verifyNotes(alpha),
  clients: afterRemoval,
});
record("other-project-after-removal", beta, initial, {
  route: "distribution-verify",
  installation: "installed",
  disk: await verifyInstalled(beta, initial),
});
console.log(
  JSON.stringify({
    modelSelection: "unobserved",
    independentCommittedReview: "blocked",
    stageA: "incomplete",
  }),
);

async function verifyEnvelope() {
  assert.equal(process.cwd(), work);
  assert.equal(process.env.HOME, "/home/test");
  const parentNetwork = process.argv.at(2);
  assert.match(parentNetwork ?? "", /^net:\[\d+\]$/u);
  assert.notEqual(await readlink("/proc/self/ns/net"), parentNetwork);
  assert.equal(
    (await readFile("/proc/self/attr/current", "utf8")).trim(),
    "bwrap//&unpriv_bwrap (enforce)",
  );
  const net = await readFile("/proc/net/dev", "utf8");
  assert.deepEqual(
    net
      .split("\n")
      .slice(2)
      .filter(Boolean)
      .map((line) => line.split(":")[0]?.trim()),
    ["lo"],
  );
}

interface Build {
  readonly folder: string;
  readonly pin: string;
  readonly version: string;
  readonly skill: ApprovedSkill;
  readonly claudeBody: string;
}

async function describeBuild(folder: string): Promise<Build> {
  const portable = join(folder, skillFolder);
  const manifest = await readFile(join(folder, "provenance.json"), "utf8");

  const markdown = await readFile(join(portable, "SKILL.md"), "utf8");
  const { metadata, body } = parseSkillFile({
    path: "SKILL.md",
    content: markdown,
  });
  assert.ok(metadata);
  const nativeMarkdown = await readFile(
    join(folder, "claude/.claude", skillFolder, "SKILL.md"),
    "utf8",
  );
  const nativeSkill = parseSkillFile({
    path: "SKILL.md",
    content: nativeMarkdown,
  });
  assert.deepEqual(nativeSkill.problems, []);

  return {
    folder,
    pin: hash("sha256", manifest),
    version: Provenance.parse(JSON.parse(manifest)).version,
    claudeBody: nativeSkill.body.trim(),
    skill: {
      markdown,
      body: body.trim(),
      description: metadata.description,
      reference: await readFile(join(portable, reference), "utf8"),
    },
  };
}

async function createProject(name: string) {
  const project = join(work, name);
  await mkdir(project);
  assert.deepEqual(await readdir(project), []);
  await run(
    "git",
    ["init", "--quiet", "--template=", "--initial-branch=master"],
    { cwd: project },
  );
  await writeFile(join(project, retained), savedNotes, { flag: "wx" });
  return project;
}

async function install(project: string, build: Build) {
  const { stdout } = await runDistribution("apply", project, build);
  assert.match(stdout, /^Prepared:/u);
  await verifyInstalled(project, build);
}

function runDistribution(
  action: "apply" | "verify" | "remove",
  project: string,
  build: Build,
) {
  return run(
    process.execPath,
    [
      join(sourcePath, "tooling/distribution/main.ts"),
      action,
      "--project",
      project,
      "--approved",
      build.folder,
      "--pin",
      build.pin,
    ],
    { cwd: project, timeout: 10_000 },
  );
}

async function verifyInstalled(project: string, build: Build) {
  await runDistribution("verify", project, build);
  const files = await Promise.all(
    [...nativePaths(), ownership].map(async (path) => {
      const bytes = await readFile(join(project, path));
      if (path !== ownership) {
        const target = path.startsWith(".claude/") ? "claude" : "codex";
        assert.deepEqual(
          bytes,
          await readFile(join(build.folder, target, path)),
          path,
        );
      }

      return { path, sha256: hash("sha256", bytes) };
    }),
  );
  await assert.rejects(lstat(join(project, proofRole)), { code: "ENOENT" });

  return {
    files,
    proofRoleAbsent: proofRole,
    notes: await verifyNotes(project),
  };
}

async function verifyNotes(project: string) {
  const notes = await readFile(join(project, retained), "utf8");
  assert.equal(notes, savedNotes);

  return { path: retained, sha256: hash("sha256", notes) };
}

function nativePaths() {
  const paths = ["SKILL.md", reference, "LICENSE", "NOTICE"];
  return [
    stop,
    claudeReaderTarget,
    ...paths.flatMap((path) => [
      `.claude/${skillFolder}/${path}`,
      `.agents/${skillFolder}/${path}`,
    ]),
  ];
}

async function trace(stage: string, project: string, build: Build) {
  const stopResult = await run("sh", [stop, ...range], {
    cwd: project,
    timeout: 5_000,
  }).then(
    () => assert.fail("The installed Codex launcher must stop."),
    (error: unknown) => {
      assert.ok(error instanceof Error && "code" in error && error.code === 3);
      assert.ok("stderr" in error && typeof error.stderr === "string");
      assert.match(error.stderr, /Independent Codex review is unavailable/u);
      return { exitCode: error.code, detail: error.stderr.trim() };
    },
  );
  const clients = await observe({
    project,
    codexVersion,
    skill: build.skill,
    claudeBody: build.claudeBody,
  });
  record(stage, project, build, {
    route: "native-scripted-delivery",
    installation: "installed",
    independentCodexStop: stopResult,
    clients,
    disk: await verifyInstalled(project, build),
  });
}

function record(stage: string, project: string, build: Build, facts: object) {
  console.log(
    JSON.stringify({ stage, project, approval: approval(build), ...facts }),
  );
}

function approval(build: Build) {
  return { packVersion: build.version, pin: build.pin };
}

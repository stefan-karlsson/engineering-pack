import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { lstat, readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { readPackSource } from "../../files/readPackSource.ts";
import { reviewerPath } from "../../pack/assembleClaudePack.ts";
import { assemblePack } from "../../pack/assemblePack.ts";
import { claudeReaderTarget } from "../../pack/claudeCommittedReader.ts";

const directory = "claude/.claude/";
const reviewer = "agents/code-reviewer.md";
const skill = "skills/review-change/SKILL.md";

export interface ApprovedAssets {
  readonly packVersion: string;
  readonly packDigest: string;
  readonly roleBody: string;
  readonly skillBody: string;
  readonly native: ReadonlyMap<string, string>;
  readonly files: ReadonlyMap<string, string>;
  readonly buildFiles: ReadonlyMap<string, string>;
}

/** Derive approval from the trusted, read-only source tree, before opening dist. */
export async function approveAssets(source: string): Promise<ApprovedAssets> {
  const read = await readPackSource(source);
  assert.equal(read.kind, "read");
  const pack = assemblePack(read.source);
  assert.equal(pack.kind, "assembled");
  const contents = new Map(
    pack.files.map(({ path, content }) => [path, content]),
  );
  const manifest = contents.get("provenance.json");
  const role = contents.get(reviewerPath);
  const nativeSkill = contents.get(`${directory}${skill}`);
  const portableSkill = contents.get(skill);
  assert.ok(manifest && role && nativeSkill && portableSkill);
  assert.match(
    role,
    /^---\nname: code-reviewer\ndescription: [^\n]+\ntools: Read, Grep, Glob\nskills:\n {2}- review-change\n---\n/,
  );
  const native = new Map(
    Array.from(contents)
      .filter(
        ([path]) =>
          path.startsWith(directory) && path !== `claude/${claudeReaderTarget}`,
      )
      .map(([path, content]) => [path.slice(directory.length), content]),
  );
  // The restricted proof receives its prepared packet and portable review rules.
  native.set(skill, portableSkill);
  native.set(reviewer, role);

  return {
    packVersion: read.source.version,
    packDigest: hash("sha256", manifest),
    roleBody: getBody(role),
    skillBody: getBody(portableSkill),
    native,
    files: toDigests(native),
    buildFiles: toDigests(contents),
  };
}

function toDigests(
  files: ReadonlyMap<string, string>,
): ReadonlyMap<string, string> {
  return new Map(
    Array.from(files, ([path, content]) => [path, hash("sha256", content)]),
  );
}

export async function verifyFiles(
  root: string,
  expected: ReadonlyMap<string, string>,
): Promise<void> {
  assert.ok((await lstat(root)).isDirectory());
  const paths = await readdir(root, { recursive: true, withFileTypes: true });
  const found = new Map<string, string>();
  for (const entry of paths) {
    const path = join(entry.parentPath, entry.name);
    if (entry.isDirectory()) {
      continue;
    }
    assert.ok(entry.isFile(), `Unexpected asset type at ${path}`);
    const name = relative(root, path);
    found.set(name, hash("sha256", await readFile(path)));
  }
  assert.deepEqual(found, expected);
}

function getBody(source: string): string {
  const boundary = source.indexOf("\n---\n", 4);
  assert.ok(boundary > 0);
  return source.slice(boundary + 5).trim();
}

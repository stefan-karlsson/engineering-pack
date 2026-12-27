import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { createSource } from "../testing/createSource.ts";
import { checkApmOwnership } from "./apmOwnership.ts";

const launcher = ".codex/review-change.sh";
const skill = ".claude/skills/review-change/SKILL.md";
const lockName = "apm.lock.yaml";

test("compares APM claims to actual managed paths without searching comments", async () => {
  await using source = await createSource();
  const path = join(source.outside, lockName);
  await writeFile(
    path,
    `${createLock(".agents/skills/another/SKILL.md")}# ${launcher} ${skill}\n`,
  );

  await checkApmOwnership(source.outside, [launcher, skill]);

  await writeFile(path, createLock(launcher));
  await assert.rejects(
    checkApmOwnership(source.outside, [launcher, skill]),
    /already owns.*apm.lock.yaml/u,
  );
  await writeFile(path, createLock(".claude/skills/review-change"));
  await assert.rejects(
    checkApmOwnership(source.outside, [launcher, skill]),
    /already owns.*apm.lock.yaml/u,
  );
});

test("accepts the empty lock left by uninstall and refuses ambiguous ownership", async () => {
  await using source = await createSource();
  const path = join(source.outside, lockName);
  await writeFile(
    path,
    "lockfile_version: '2'\napm_version: 1.0.1\ndependencies: []\ndeployments: []\n",
  );

  await checkApmOwnership(source.outside, [launcher]);

  const malformed = [
    createLock(launcher).replace("'4'", "'9'"),
    createLock(launcher).replace("scope: project", "scope: user"),
    createLock(launcher).replace(
      `value: ${launcher}`,
      "value: .codex/elsewhere.sh",
    ),
    createLock(launcher).replace(
      `value: ${launcher}`,
      `value: another\n  value: ${launcher}`,
    ),
    createLock(`../${launcher}`),
  ];
  for (const lock of malformed) {
    await writeFile(path, lock);
    await assert.rejects(
      checkApmOwnership(source.outside, [launcher]),
      /unsupported or ambiguous APM lock/u,
    );
  }
});

const notes = ".agents/skills/another";
const notesFile = `${notes}/SKILL.md`;
const digest = `sha256:${"c".repeat(64)}`;

test("accepts directory and shared claims alongside an unrelated dependency with no integrations", async () => {
  await using source = await createSource();
  const path = join(source.outside, lockName);
  await writeFile(path, sharedLock);

  await checkApmOwnership(source.outside, [launcher, skill]);
  await assert.rejects(
    checkApmOwnership(source.outside, [notesFile]),
    /APM already owns/u,
  );
});

test("rejects contradictory owners and per-dependency hashes on unrelated paths", async () => {
  await using source = await createSource();
  const path = join(source.outside, lockName);
  const variants = [
    sharedLock +
      `- {kind: project-relative, scope: project, target: codex, value: ${notesFile}, owners: [./second], active_owner: ./second, content_hash: "${digest}"}\n`,
    sharedLock
      .replace(
        "active_owner: ./first, content_hash: null",
        "active_owner: ./missing, content_hash: null",
      )
      .replace(
        "owners: [./first], active_owner: ./missing",
        "owners: [./missing], active_owner: ./missing",
      ),
    sharedLock.replace(
      `content_hash: "${digest}"`,
      `content_hash: "sha256:${"e".repeat(64)}"`,
    ),
    sharedLock.replace(
      `deployed_files: [${notes}, ${notesFile}]`,
      `deployed_files: [${notes}]`,
    ),
  ];
  for (const lock of variants) {
    await writeFile(path, lock);
    await assert.rejects(
      checkApmOwnership(source.outside, [launcher]),
      /unsupported or ambiguous APM lock/u,
    );
  }
});

const sharedLock = `lockfile_version: '4'
apm_version: 1.0.1
dependencies:
- repo_url: _local/first
  source: local
  local_path: ./first
  deployed_files: [${notes}, ${notesFile}]
  deployed_file_hashes: {${notesFile}: "${digest}"}
- repo_url: _local/second
  source: local
  local_path: ./second
  deployed_files: [${notesFile}]
  deployed_file_hashes: {${notesFile}: "${digest}"}
- repo_url: _local/no-integrations
  source: local
  local_path: ./no-integrations
deployments:
- {kind: project-relative, scope: project, target: codex, value: ${notes}, owners: [./first], active_owner: ./first, content_hash: null}
- {kind: project-relative, scope: project, target: codex, value: ${notesFile}, owners: [./first, ./second], active_owner: ./first, content_hash: "${digest}"}
- {kind: project-relative, scope: project, target: agent-skills, value: ${notesFile}, owners: [./second], active_owner: ./second, content_hash: "${digest}"}
`;

function createLock(path: string) {
  return `lockfile_version: '4'
apm_version: 1.0.1
dependencies:
- repo_url: _local/package
  source: local
  local_path: ./package
  deployed_files: [${path}]
deployments:
- kind: project-relative
  scope: project
  target: claude
  value: ${path}
  owners: [./package]
  active_owner: ./package
  content_hash: null
`;
}

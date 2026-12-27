import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, readdir, readFile, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { createSource } from "../testing/createSource.ts";
import {
  assertWorktreeRoot,
  canonicalize,
  checkProjectDestinations,
} from "./projectBoundary.ts";

const record = "engineering-pack.lock.json";
const skill = ".claude/skills/review-change/SKILL.md";
const launcher = ".codex/review-change.sh";

test("rejects all personal destination layouts before calling a writer", async () => {
  await using source = await createSource();
  const project = join(source.outside, "project");
  const home = join(source.outside, "home");
  const alias = join(source.outside, "alias");
  await mkdir(project);
  await mkdir(home);
  await mkdir(join(project, ".claude"));
  await writeFile(join(project, ".claude/settings.json"), "fixture");
  await symlink(project, alias);

  await assert.rejects(
    checkProjectDestinations(
      {
        project,
        home,
        claudeHome: join(alias, ".claude"),
        codexHome: join(home, ".codex"),
      },
      [skill, launcher, record],
    ),
    /overlaps personal configuration/u,
  );
  await assert.rejects(
    checkProjectDestinations(
      {
        project,
        home,
        claudeHome: join(home, ".claude"),
        codexHome: `${alias}/.codex/only-this-subtree/..`,
      },
      [skill, launcher, record],
    ),
    /overlaps personal configuration/u,
  );
  await assert.rejects(
    checkProjectDestinations(
      {
        project,
        home,
        claudeHome: join(home, ".claude"),
        codexHome: join(alias, record, "missing"),
      },
      [skill, launcher, record],
    ),
    /overlaps personal configuration/u,
  );

  assert.deepEqual(await readdir(project), [".claude"]);
  assert.deepEqual(await readdir(join(project, ".claude")), ["settings.json"]);
  assert.equal(
    await readFile(join(project, ".claude/settings.json"), "utf8"),
    "fixture",
  );
});

test("resolves dangling aliases and symlink parent traversal without creating directories", async () => {
  await using source = await createSource();
  const actual = join(source.outside, "actual");
  const child = join(actual, "inner");
  const alias = join(source.outside, "alias");
  const dangling = join(actual, "absent");
  await mkdir(child, { recursive: true });
  await symlink(child, alias);
  await symlink("absent", join(actual, "dangling"));

  assert.equal(
    await canonicalize(`${alias}/../dangling/custom`),
    join(dangling, "custom"),
  );
  assert.deepEqual((await readdir(actual)).toSorted(), ["dangling", "inner"]);
});

test("requires a real worktree root and strips inherited Git overrides", async () => {
  await using source = await createSource();
  const ordinary = join(source.outside, "ordinary");
  const linked = join(source.outside, "linked");
  const fake = join(source.outside, "fake");
  const aliased = join(source.outside, "aliased");
  await mkdir(ordinary);
  await mkdir(fake);
  await mkdir(aliased);
  await writeFile(join(fake, ".git"), "invalid pointer");
  const clean = {
    PATH: process.env.PATH,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
  };
  execFileSync("git", ["init", "-q"], { cwd: ordinary, env: clean });
  execFileSync(
    "git",
    ["worktree", "add", "--quiet", "--orphan", "-b", "fixture", linked],
    { cwd: ordinary, env: clean },
  );
  const malicious = {
    ...clean,
    GIT_DIR: join(ordinary, ".git"),
    GIT_WORK_TREE: fake,
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: "core.bare",
    GIT_CONFIG_VALUE_0: "true",
  };

  await assertWorktreeRoot(ordinary, malicious);
  await assertWorktreeRoot(linked, malicious);
  await symlink(join(ordinary, ".git"), join(aliased, ".git"));
  assert.equal(
    execFileSync("git", ["rev-parse", "--show-toplevel"], {
      cwd: aliased,
      env: clean,
      encoding: "utf8",
    }).trim(),
    aliased,
  );
  await assert.rejects(assertWorktreeRoot(aliased, clean), /Unsafe path/u);
  assert.deepEqual(await readdir(aliased), [".git"]);
  await assert.rejects(
    assertWorktreeRoot(fake, malicious),
    /valid Git worktree/u,
  );
  const marker = await readFile(join(linked, ".git"), "utf8");
  assert.match(marker, /^gitdir: /u);
  const child = join(linked, "subdirectory");
  await mkdir(child);
  await assert.rejects(assertWorktreeRoot(child, clean), /root of a project/u);
  assert.deepEqual(await readdir(fake), [".git"]);
});

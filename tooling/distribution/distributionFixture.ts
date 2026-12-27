import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { hash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { writePack } from "../files/writePack.ts";
import { assemblePack } from "../pack/assemblePack.ts";
import { apacheLicense, writeSkill } from "../testing/createSource.ts";

type StopBoundary =
  "before-link" | "after-link" | "before-cleanup" | "replace-staging";

const previousVersion = "1.2.3";
const nextVersion = "1.2.4";
export const protectedFiles = [
  ".claude/skills/review-change/notes.md",
  ".claude/settings.json",
  ".codex/config.toml",
  ".agents/review-record.json",
];

export async function createFixture(root: string) {
  const project = join(root, "project");
  const home = join(root, "home");
  await mkdir(home);
  await mkdir(project);
  const env = {
    PATH: process.env.PATH,
    HOME: home,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
  };
  execFileSync("git", ["init", "--quiet"], { cwd: project, env });
  await writeFile(join(project, ".disposable-distribution-fixture"), "");

  for (const path of protectedFiles) {
    await mkdir(dirname(join(project, path)), { recursive: true });
    await writeFile(join(project, path), path);
  }
  const previous = await createBuild(root, previousVersion);
  const next = await createBuild(root, nextVersion);
  return {
    project,
    previous,
    next,
    run(
      action: string,
      build?: ApprovedBuild,
      stopAt?: string,
      adopt = false,
      boundary?: StopBoundary,
    ) {
      const preload = stopAt
        ? ["--import", join(import.meta.dirname, "interruptFixture.ts")]
        : [];
      const flags = build
        ? ["--approved", build.folder, "--pin", build.pin]
        : [];
      return spawnSync(
        process.execPath,
        [
          ...preload,
          join(import.meta.dirname, "main.ts"),
          action,
          "--project",
          project,
          ...flags,
          ...(adopt ? ["--adopt"] : []),
        ],
        {
          cwd: project,
          env: {
            ...env,
            PACK_TEST_PROJECT: project,
            PACK_TEST_STOP_AT: stopAt,
            PACK_TEST_STOP_BOUNDARY: boundary,
          },
          encoding: "utf8",
          timeout: 15_000,
        },
      );
    },
  };
}

export interface ApprovedBuild {
  readonly folder: string;
  readonly pin: string;
}

async function createBuild(
  root: string,
  version: string,
): Promise<ApprovedBuild> {
  const build = assemblePack({
    name: "fixture-pack",
    version,
    repository: "https://example.com/fixture",
    license: apacheLicense,
    notice: "Fixture notice.\n",
    skillFiles: [
      {
        path: "skills/review-change/SKILL.md",
        content: writeSkill(
          "review-change",
          `Version ${version}. Read [examples](references/example-reviews.md).`,
        ),
      },
      {
        path: "skills/review-change/references/example-reviews.md",
        content: `Example from ${version}.\n`,
      },
    ],
  });
  assert.equal(build.kind, "assembled");
  const folder = join(root, version);
  await writePack(folder, build.files);
  const pin = hash("sha256", await readFile(join(folder, "provenance.json")));
  return { folder, pin };
}

export type Fixture = Awaited<ReturnType<typeof createFixture>>;
type Outcome = ReturnType<Fixture["run"]>;

export function stopped(outcome: Outcome) {
  assert.equal(outcome.signal, "SIGKILL", outcome.stderr);
  assert.match(outcome.stderr, /Stopped after changing/u);
}

export function completed(outcome: Outcome, expected: RegExp) {
  assert.equal(outcome.status, 0, outcome.stderr);
  assert.match(outcome.stdout, expected);
  assert.match(outcome.stdout, /Client loading is unverified/u);
}

export function refused(outcome: Outcome, expected: RegExp) {
  assert.equal(outcome.status, 1, outcome.stderr);
  assert.match(outcome.stderr, expected);
  assert.equal(outcome.stdout, "");
}

export async function readApproved(build: ApprovedBuild, path: string) {
  const runtime = path.startsWith(".claude/") ? "claude" : "codex";
  return readFile(join(build.folder, runtime, path), "utf8");
}

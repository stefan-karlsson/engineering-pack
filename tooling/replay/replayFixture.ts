import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  stageFixture,
  verifyReference,
  verifyReviewedInputs,
} from "./sealedFixture.ts";

interface RunInput {
  readonly directory: string;
  readonly temporary: string;
  readonly executable: string;
  readonly args: readonly string[];
}

interface ReplayAttempt {
  readonly directory: string;
  readonly referenceCount: number;
  readonly temporary: string;
  readonly attempt: string;
  readonly digest: string;
}

interface RunChallengeInput {
  readonly replay: ReplayAttempt;
  readonly name: "challenge.py" | "ordering_mutations.py";
}

interface LaunchReplayInput {
  readonly kit: string;
  readonly temporary: string;
  readonly runs: string;
}

const fixture = fileURLToPath(new URL("fixture/", import.meta.url));

function replay(directory: string): ReplayAttempt {
  const kit = join(directory, "kit");
  const temporary = join(directory, "tmp");
  mkdirSync(directory, { mode: 0o700 });
  stageFixture({ directory, source: fixture });
  mkdirSync(temporary, { mode: 0o700 });

  const runs = join(kit, "runs");
  const output = launchReplay({ kit, temporary, runs });
  const attempts = readdirSync(runs);
  assert.equal(attempts.length, 1, "Expected a fresh attempt");
  const name = attempts[0];
  const digest = /^passed {2}(?<hash>[0-9a-f]{64})$/m.exec(output)?.groups
    ?.hash;
  assert.ok(name && digest, "Missing completed attempt or receipt digest");
  const attempt = join(runs, name);
  assert.equal(output.split("\n")[0], attempt);
  run({
    directory: kit,
    temporary,
    executable: "/usr/bin/python3",
    args: ["-I", "-B", "private/verify.py", attempt, digest],
  });

  const referenceCount = verifyReference({ attempt, directory });
  return { directory, temporary, attempt, digest, referenceCount };
}

function runChallenge(input: RunChallengeInput): string {
  const {
    name,
    replay: { directory, temporary, attempt, digest },
  } = input;
  verifyReviewedInputs(directory);
  return run({
    directory: name === "challenge.py" ? directory : join(directory, "kit"),
    temporary,
    executable: "/usr/bin/python3",
    args: ["-I", "-B", join(directory, name), attempt, digest],
  });
}

function launchReplay(input: LaunchReplayInput): string {
  const { kit, temporary, runs } = input;
  try {
    return run({
      directory: kit,
      temporary,
      executable: "/bin/sh",
      args: ["replay.sh"],
    });
  } catch (error) {
    const attempt = existsSync(runs) ? readdirSync(runs)[0] : undefined;
    const log = attempt && join(runs, attempt, "replay.log");
    const detail = log && existsSync(log) ? readFileSync(log, "utf8") : "";
    throw new Error(
      `Development replay failed.${detail ? `\n${detail}` : ""}`,
      {
        cause: error,
      },
    );
  }
}

function run(input: RunInput): string {
  const { args, directory, executable, temporary } = input;
  return execFileSync(executable, args, {
    cwd: directory,
    env: {
      HOME: temporary,
      LANG: "C.UTF-8",
      PATH: "/usr/bin:/bin",
      TMPDIR: temporary,
    },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 180_000,
  });
}

export { fixture, replay, runChallenge };

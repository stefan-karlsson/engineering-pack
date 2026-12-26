import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { rmSync } from "node:fs";
import {
  lstat,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  rm,
} from "node:fs/promises";
import { devNull, tmpdir } from "node:os";
import { join } from "node:path";

export interface DisposableFolder extends AsyncDisposable {
  readonly path: string;
}

/** What the tests themselves run Git with: none of the user's settings. */
export const isolatedEnvironment = {
  PATH: process.env.PATH,
  GIT_CONFIG_GLOBAL: devNull,
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_TEMPLATE_DIR: "",
};

// The code under test keeps these two settings. The others are what a hook of
// another repository would leave behind, and must have no effect.
process.env.GIT_CONFIG_GLOBAL = devNull;
process.env.GIT_CONFIG_NOSYSTEM = "1";
process.env.GIT_DIR = "/nonexistent/other.git";
process.env.GIT_INDEX_FILE = "/nonexistent/other-index";

const openFolders = new Set<string>();

// A test that fails before it holds its folder, or that somebody stops, never
// gets to its own cleanup. Without a listener, a signal would skip this too.
process.once("exit", () => {
  for (const path of openFolders) {
    rmSync(path, { recursive: true, force: true });
  }
});
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.once(signal, () => process.exit(1));
}

/**
 * Makes a private folder. It is removed at the end of the test, or at the
 * latest when the test process ends.
 */
export async function createDisposableFolder(): Promise<DisposableFolder> {
  const path = await mkdtemp(join(tmpdir(), "change-selection-"));
  openFolders.add(path);

  return {
    path,
    [Symbol.asyncDispose]: async () => {
      await rm(path, { recursive: true, force: true });
      openFolders.delete(path);
    },
  };
}

/** Runs Git to set up a fixture. Throws when it fails. */
export function setUpGit(input: {
  readonly folder: string;
  readonly parameters: readonly string[];
  readonly input?: string | Buffer;
}): string {
  const { folder, parameters, input: text = "" } = input;

  return execFileSync("git", parameters, {
    cwd: folder,
    encoding: "utf8",
    input: text,
    env: isolatedEnvironment,
  }).trim();
}

export interface RunControlInput {
  readonly folder: string;
  readonly parameters: readonly string[];
  readonly timeLimit?: number;
}

/** How a plain Git command ended. Its output counts only with its exit code. */
export type ControlRun =
  | {
      readonly kind: "ended";
      readonly exitCode: number;
      readonly output: string;
      readonly errorText: string;
    }
  /** It ran out of time, as when it waits for a pipe. */
  | { readonly kind: "stopped" };

/**
 * Runs a plain Git command as a positive control: it does what the code under
 * test must not. Throws when Git does not start or crashes.
 */
export function runControl(input: RunControlInput): ControlRun {
  const { folder, parameters, timeLimit = 20_000 } = input;
  const { stdout, stderr, status, signal, error } = spawnSync(
    "git",
    parameters,
    {
      cwd: folder,
      encoding: "utf8",
      env: isolatedEnvironment,
      timeout: timeLimit,
      killSignal: "SIGKILL",
    },
  );
  if (error !== undefined && "code" in error && error.code === "ETIMEDOUT") {
    return { kind: "stopped" };
  }
  if (error !== undefined || status === null) {
    throw new Error(`Git did not end by itself (${signal}).`, { cause: error });
  }

  return { kind: "ended", exitCode: status, output: stdout, errorText: stderr };
}

/** Returns the output of a control that has to succeed. */
export function readControl(input: RunControlInput): string {
  const run = runControl(input);
  assert.ok(
    run.kind === "ended" && run.exitCode === 0,
    `git ${input.parameters.join(" ")}: ${JSON.stringify(run)}`,
  );

  return run.output;
}

/** Reads committed bytes with the command that the README gives to callers. */
export function readBlob(input: {
  readonly folder: string;
  readonly blobId: string;
}): Buffer {
  const { folder, blobId } = input;

  return execFileSync(
    "git",
    ["--no-replace-objects", "--no-lazy-fetch", "cat-file", "blob", blobId],
    { cwd: folder, env: isolatedEnvironment },
  );
}

/**
 * Returns the type, mode, time and content digest of everything in a folder,
 * the index and all of `.git` included.
 */
export async function takeSnapshot(
  folder: string,
): Promise<ReadonlyMap<string, string>> {
  const paths = (await readdir(folder, { recursive: true })).sort();
  const states = await Promise.all(
    [".", ...paths].map(async (path) => {
      const { mode, mtimeNs } = await lstat(join(folder, path), {
        bigint: true,
      });
      const content = await readContent(join(folder, path));
      const digest = createHash("sha256").update(content).digest("hex");

      return [path, `${mode.toString(8)} ${mtimeNs} ${digest}`] as const;
    }),
  );

  return new Map(states);
}

async function readContent(path: string): Promise<Buffer | string> {
  const file = await lstat(path);
  if (file.isSymbolicLink()) {
    return readlink(path);
  }

  return file.isFile() ? readFile(path) : "";
}

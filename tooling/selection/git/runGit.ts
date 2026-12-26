import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { devNull, tmpdir } from "node:os";
import { join } from "node:path";
import { env } from "node:process";
import { promisify } from "node:util";

export interface RunGitInput {
  readonly folder: string;
  readonly parameters: readonly string[];
  /** True for a question that Git answers with exit code 1 when it finds nothing. */
  readonly canFindNothing: boolean;
  /** Milliseconds after which the command is killed. */
  readonly timeLimit: number;
}

const runFile = promisify(execFile);

const maxOutputBytes = 64 * 1024 * 1024;

const foundNothingExitCode = 1;

/** Even `git diff-tree` starts a configured file monitor. */
const programsOff = [
  "-c",
  "core.fsmonitor=false",
  "-c",
  `core.hooksPath=${devNull}`,
];

/** Settings that say where Git finds the user's own configuration. */
const keptGitVariables = new Set([
  "GIT_CONFIG_GLOBAL",
  "GIT_CONFIG_NOSYSTEM",
  "GIT_CONFIG_SYSTEM",
]);

/**
 * A file that does not exist, which Git takes for an empty index. Commands such
 * as `git diff-tree` read the index without a need, and reading a split index
 * renews the time of its shared file.
 */
const missingIndex = join(tmpdir(), `no-index-${randomUUID()}`);

/**
 * Runs one Git command that reads commits, refs or settings. Returns its bytes,
 * because a name in Git need not be text, or none when Git finds nothing. Throws when the command fails, gives too much output
 * or runs out of time, for example because a file it reads is a pipe.
 */
export async function runGit(input: RunGitInput): Promise<Buffer> {
  const { folder, parameters, canFindNothing, timeLimit } = input;
  try {
    const { stdout } = await runFile(
      "git",
      ["--no-pager", ...programsOff, ...parameters],
      {
        cwd: folder,
        encoding: "buffer",
        env: toReadOnlyEnvironment(),
        maxBuffer: maxOutputBytes,
        timeout: timeLimit,
        killSignal: "SIGKILL",
      },
    );

    return stdout;
  } catch (error) {
    if (canFindNothing && hasFoundNothing(error)) {
      return Buffer.alloc(0);
    }

    throw new Error(`Git could not read the repository in ${folder}.`, {
      cause: error,
    });
  }
}

/**
 * Drops inherited variables such as GIT_DIR, which a hook sets and which would
 * point Git at another repository. Hides the index. Stops grafts and replaced
 * objects, which rewrite history locally, and stops trace files, downloads and
 * prompts.
 */
function toReadOnlyEnvironment(): NodeJS.ProcessEnv {
  const inherited = Object.entries(env).filter(
    ([name]) => !name.startsWith("GIT_") || keptGitVariables.has(name),
  );

  return {
    ...Object.fromEntries(inherited),
    GIT_GRAFT_FILE: devNull,
    GIT_INDEX_FILE: missingIndex,
    GIT_NO_LAZY_FETCH: "1",
    GIT_NO_REPLACE_OBJECTS: "1",
    GIT_OPTIONAL_LOCKS: "0",
    GIT_TERMINAL_PROMPT: "0",
    GIT_TRACE2: "0",
    GIT_TRACE2_EVENT: "0",
    GIT_TRACE2_PERF: "0",
    LC_ALL: "C",
  };
}

function hasFoundNothing(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    error.code === foundNothingExitCode
  );
}

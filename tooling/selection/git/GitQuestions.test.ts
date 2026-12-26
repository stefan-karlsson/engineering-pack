import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";
import { createGitRepository } from "../index.ts";
import { createHistory } from "../testing/history/createHistory.ts";
import { createGitQuestions } from "./GitQuestions.ts";

interface CommandEnd {
  readonly code: number | null;
  readonly signal: string | null;
}

test("a time limit that would never stop Git is refused", () => {
  const wrong = [0, -1, 1.5, 600_001, Number.NaN, Number.POSITIVE_INFINITY];
  for (const timeLimit of wrong) {
    assert.throws(() => createGitRepository(".", { timeLimit }), RangeError);
  }
  for (const timeLimit of [1, 600_000]) {
    createGitRepository(".", { timeLimit });
  }
});

test("a failed or stopped command never counts as nothing found", async () => {
  await using history = await createHistory({
    format: "sha1",
    kind: "stand-in",
  });
  const { folder, gitFolder, ids } = history;
  const git = createGitQuestions({ folder, timeLimit: 20_000 });
  const impatient = createGitQuestions({ folder, timeLimit: 300 });
  const search = ["merge-base", "--all", ids.main, ids.pinned];

  // Control: exit code 1 does mean that nothing was found.
  const nothing = await git.find("rev-parse", "--verify", "-q", "no-such-name");
  assert.equal(nothing.length, 0);
  // The stand-ins are no commits, so this ends with exit code 128.
  const failed = await findCause(git.find(...search));
  execFileSync("mkfifo", [join(gitFolder, "shallow")]);
  const stopped = await findCause(
    impatient.find("rev-parse", "--is-shallow-repository"),
  );

  assert.deepEqual(
    [failed, stopped],
    [
      { code: 128, signal: null },
      { code: null, signal: "SIGKILL" },
    ],
  );
});

/** Says how the Git command ended that made an answer fail. */
async function findCause(answer: Promise<Buffer>): Promise<CommandEnd> {
  const error = await answer.then(
    () => assert.fail("This was taken for an answer."),
    (reason: Error) => reason,
  );
  assert.match(error.message, /could not read/);
  const { code, signal } = error.cause as CommandEnd;

  return { code, signal };
}

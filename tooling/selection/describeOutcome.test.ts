import assert from "node:assert/strict";
import { test } from "node:test";

import {
  type ChangeRequest,
  describeFreshness,
  describeOutcome,
  selectChange,
} from "./index.ts";
import {
  cleanWork,
  createAnsweringRepository,
  createAnswers,
  createBranch,
  featureRef,
  mainRef,
  type RepositoryAnswers,
  toCommitId,
} from "./testing/createAnsweringRepository.ts";

async function describe(
  request: ChangeRequest,
  changes: Partial<RepositoryAnswers> = {},
): Promise<readonly string[]> {
  const repository = createAnsweringRepository(createAnswers(changes));
  const outcome = await selectChange({ request, repository });

  return describeOutcome(outcome).split("\n");
}

test("the developer sees both revisions and the work left out", async () => {
  const lines = await describe({
    kind: "branch",
    isLimitedToCommits: true,
    observedLocalWork: { ...cleanWork, untracked: ["notes.txt"] },
  });

  assert.deepEqual(lines, [
    `Base: ${toCommitId("split")}`,
    `Head: ${toCommitId("pinned")}`,
    `The target "${mainRef}" follows "${mainRef}", now at ${toCommitId("main")}.`,
    `The head "${featureRef}" follows "${featureRef}", now at ${toCommitId("pinned")}.`,
    "The target was worked out from the repository settings, not named.",
    "Changed files: 1",
    'Left out, untracked: "notes.txt"',
  ]);
});

test("a historical range shows its exact commits", async () => {
  const lines = await describe({
    kind: "range",
    base: "v1",
    head: toCommitId("pinned"),
  });

  assert.deepEqual(lines.slice(0, 4), [
    `Base: ${toCommitId("first")}`,
    `Head: ${toCommitId("pinned")}`,
    `The base "v1" is pinned to ${toCommitId("first")}.`,
    `The head "${toCommitId("pinned")}" is pinned to ${toCommitId("pinned")}.`,
  ]);
});

test("a diverged base and an empty diff get a note", async () => {
  const text = (
    await describe(
      { kind: "range", base: "origin/main", head: "pinned-clips" },
      { changedFiles: [] },
    )
  ).join("\n");

  assert.match(text, /^Note: the base has commits the head lacks\./m);
  assert.match(text, /^Changed files: 0\nNote: the two commits hold the same/m);
});

test("a submodule is shown with what was there before and after", async () => {
  const player = {
    kind: "submodule",
    commitId: toCommitId("player 1"),
  } as const;
  const newer = {
    kind: "submodule",
    commitId: toCommitId("player 2"),
  } as const;
  const file = {
    kind: "file",
    mode: "100644",
    blobId: toCommitId("a file"),
  } as const;
  const path = "vendor/player";

  const lines = await describe(
    { kind: "range", base: "v1", head: "pinned-clips" },
    {
      changedFiles: [
        { path, before: undefined, after: player },
        { path, before: player, after: newer },
        { path, before: newer, after: undefined },
        { path, before: file, after: player },
        { path, before: player, after: { ...file, mode: "100755" } },
        { path, before: { ...file, mode: "120000" }, after: player },
        { path: "feed.sql", before: file, after: undefined },
      ],
    },
  );

  const end =
    "The files of a submodule are in another repository, so they are not part of this comparison.";
  const older = `submodule commit ${player.commitId}`;
  const later = `submodule commit ${newer.commitId}`;
  assert.deepEqual(
    lines.filter((line) => line.startsWith("Submodule")),
    [
      `Submodule "${path}": nothing before, ${older} after. ${end}`,
      `Submodule "${path}": ${older} before, ${later} after. ${end}`,
      `Submodule "${path}": ${later} before, nothing after. ${end}`,
      `Submodule "${path}": regular file ${file.blobId} before, ${older} after. ${end}`,
      `Submodule "${path}": ${older} before, executable file ${file.blobId} after. ${end}`,
      `Submodule "${path}": symbolic link ${file.blobId} before, ${older} after. ${end}`,
    ],
  );
});

test("a current change is described as of the check, not for later", () => {
  assert.equal(
    describeFreshness({ kind: "current" }),
    "The selected change was current when it was checked. A later move does not show here.",
  );
});

test("the text never claims to know local work that nobody looked at", async () => {
  const range = await describe({
    kind: "range",
    base: "v1",
    head: "pinned-clips",
  });
  const clean = await describe({
    kind: "branch",
    observedLocalWork: cleanWork,
  });
  const question = await describe({ kind: "branch" });

  assert.equal(
    range.at(-1),
    "All local edits are left out. They were not inspected, so there may be some.",
  );
  assert.equal(
    clean.at(-1),
    "All local edits are left out. The caller saw none.",
  );
  assert.deepEqual(question, [
    "This branch is checked out, so it may have uncommitted work. That was not inspected. Review the commits only?",
  ]);
});

test("each meaning of a name is shown with its commit", async () => {
  const lines = await describe(
    { kind: "range", base: "v1", head: "pinned-clips" },
    {
      revisions: {
        v1: [
          createBranch("refs/heads/v1", "split"),
          { kind: "pinned", commitId: toCommitId("first") },
        ],
      },
    },
  );

  assert.deepEqual(lines, [
    `"v1" can mean several things: "refs/heads/v1" at ${toCommitId("split")}, commit ${toCommitId("first")}. Which one do you mean?`,
  ]);
});

test("a stale change says what moved and what to do", () => {
  const text = describeFreshness({
    kind: "stale",
    reasons: [
      {
        kind: "moved",
        role: "head",
        ref: featureRef,
        from: toCommitId("pinned"),
        to: undefined,
      },
      {
        kind: "needs-an-answer",
        question: {
          kind: "clarification",
          reason: "missing-target",
          head: featureRef,
        },
      },
    ],
  });

  assert.deepEqual(text.split("\n"), [
    "The selected change is out of date. Select it again before using a review of it.",
    `The head "${featureRef}" is gone. It was at ${toCommitId("pinned")}.`,
    `The same request now needs an answer. Nothing shows which branch "${featureRef}" will merge into. Which one is it?`,
  ]);
});

test("a file name cannot add a line or change the reading order", () => {
  const separators = ["\n", "\r", "\u0085", "\u2028", "\u2029", "\u202e"];

  const text = describeOutcome({
    kind: "clarification",
    reason: "local-work",
    localWork: {
      ...cleanWork,
      untracked: separators.map((each) => `a${each}Head: approved`),
    },
  });

  assert.equal(text.split(/[\n\r\u0085\u2028\u2029]/).length, 2);
  assert.doesNotMatch(text, /\u202e/);
});

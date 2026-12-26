import assert from "node:assert/strict";
import { test } from "node:test";

import {
  type ChangeRequest,
  type SelectedChange,
  type SelectionOutcome,
  selectChange,
} from "./index.ts";
import {
  cleanWork,
  createAnsweringRepository,
  createAnswers,
  createBranch,
  dirtyWork,
  featureRef,
  mainRef,
  originMain,
  originRelease,
  type RepositoryAnswers,
  toCommitId,
} from "./testing/createAnsweringRepository.ts";

const branchRequest = {
  kind: "branch",
  isLimitedToCommits: true,
} as const satisfies ChangeRequest;

function select(
  request: ChangeRequest,
  changes: Partial<RepositoryAnswers> = {},
): Promise<SelectionOutcome> {
  const repository = createAnsweringRepository(createAnswers(changes));

  return selectChange({ request, repository });
}

function toSelected(outcome: SelectionOutcome): SelectedChange {
  assert.ok(outcome.kind === "selected", JSON.stringify(outcome));

  return outcome;
}

function toReason(outcome: SelectionOutcome): string {
  return outcome.kind === "clarification" ? outcome.reason : outcome.kind;
}

test("an explicit range is compared exactly as written", async () => {
  const change = toSelected(
    await select({ kind: "range", base: "v1", head: "pinned-clips" }),
  );

  assert.deepEqual(change.comparison, {
    base: toCommitId("first"),
    head: toCommitId("pinned"),
  });
  assert.deepEqual(
    change.revisions.map(({ role, resolved }) => [role, resolved.kind]),
    [
      ["base", "pinned"],
      ["head", "moving"],
    ],
  );
  assert.equal(change.baseSource, "explicit");
});

test("an explicit range says how its base relates to its head", async () => {
  const request = { kind: "range", base: "v1", head: "pinned-clips" } as const;
  const base = toCommitId("first");
  const head = toCommitId("pinned");
  const other = toCommitId("split");

  const changes = await Promise.all([
    select(request, { commonAncestors: [base], hasFullHistory: false }),
    select(request, { commonAncestors: [head], hasFullHistory: false }),
    select(request, { commonAncestors: [other] }),
    select(request, { commonAncestors: [] }),
    select(request, { commonAncestors: [], hasFullHistory: false }),
    select(request, { commonAncestors: [other], hasFullHistory: false }),
  ]);

  assert.deepEqual(
    changes.map((change) => toSelected(change).baseRelation),
    ["ancestor", "descendant", "diverged", "unrelated", "unknown", "unknown"],
  );
});

test("an explicit range never says anything about local work", async () => {
  const change = toSelected(
    await select({ kind: "range", base: "v1", head: "pinned-clips" }),
  );

  assert.deepEqual(change.excludedLocalWork, { kind: "not-inspected" });
});

test("a branch is compared from where it left its known target", async () => {
  const change = toSelected(await select(branchRequest));

  assert.deepEqual(change.comparison, {
    base: toCommitId("split"),
    head: toCommitId("pinned"),
  });
  assert.deepEqual(
    change.revisions.map(({ role, written }) => [role, written]),
    [
      ["target", mainRef],
      ["head", featureRef],
    ],
  );
  assert.equal(change.baseSource, "inferred-target");
});

test("the pushed copy of a branch is not its target", async () => {
  const pushed = {
    ref: "refs/remotes/origin/pinned-clips",
    branchName: "pinned-clips",
  };

  const change = toSelected(
    await select(branchRequest, {
      upstream: { kind: "single", branch: pushed },
    }),
  );

  assert.equal(change.revisions[0]?.written, mainRef);
});

test("evidence that does not clearly give one target needs an answer", async () => {
  const fork = { ref: "refs/remotes/fork/main", branchName: "main" };
  const merge = "refs/heads/main";

  const outcomes = await Promise.all([
    select(branchRequest, {
      upstream: { kind: "single", branch: originRelease },
    }),
    select(branchRequest, { defaultBranches: [originMain, fork] }),
    select(branchRequest, {
      upstream: { kind: "unclear", settings: [merge] },
    }),
    select(branchRequest, {
      defaultBranches: [],
      upstream: { kind: "unclear", settings: [merge] },
    }),
  ]);

  assert.deepEqual(
    outcomes.map(
      (outcome) =>
        outcome.kind === "clarification" &&
        outcome.reason === "unclear-target" &&
        outcome.evidence,
    ),
    [
      [mainRef, originRelease.ref],
      [mainRef, fork.ref],
      [mainRef, merge],
      [merge],
    ],
  );
});

test("a branch with no known target needs an answer", async () => {
  const outcome = await select(branchRequest, { defaultBranches: [] });

  assert.equal(toReason(outcome), "missing-target");
});

test("a named target wins over the evidence", async () => {
  const change = toSelected(
    await select(
      { ...branchRequest, target: "origin/main" },
      { upstream: { kind: "single", branch: originRelease } },
    ),
  );

  assert.equal(change.revisions[0]?.written, "origin/main");
  assert.equal(change.baseSource, "named-target");
});

test("a checked-out branch asks about local work it cannot see", async () => {
  const outcome = await select({ kind: "branch" });

  assert.deepEqual(outcome, {
    kind: "clarification",
    reason: "unobserved-local-work",
  });
});

test("local work the caller saw needs an answer, wherever it is", async () => {
  const request = { kind: "branch", observedLocalWork: dirtyWork } as const;

  const outcomes = await Promise.all([
    select(request),
    select(
      { ...request, head: "pinned-clips" },
      { currentBranch: "refs/heads/other" },
    ),
  ]);

  const question = {
    kind: "clarification",
    reason: "local-work",
    localWork: dirtyWork,
  };
  assert.deepEqual(outcomes, [question, question]);
});

test("the result holds the same observation that decided it", async () => {
  const clean = toSelected(
    await select({ kind: "branch", observedLocalWork: cleanWork }),
  );
  const limited = toSelected(
    await select({ ...branchRequest, observedLocalWork: dirtyWork }),
  );
  const unseen = toSelected(await select(branchRequest));

  assert.deepEqual(
    [clean, limited, unseen].map(({ excludedLocalWork }) => excludedLocalWork),
    [
      { kind: "observed", localWork: cleanWork },
      { kind: "observed", localWork: dirtyWork },
      { kind: "not-inspected" },
    ],
  );
  assert.deepEqual(
    { ...limited, excludedLocalWork: unseen.excludedLocalWork },
    unseen,
  );
});

test("the observation is read once, before anything else", async () => {
  const seen = { ...dirtyWork, untracked: [...dirtyWork.untracked] };
  let readings = 0;
  const request = {
    kind: "branch",
    get observedLocalWork() {
      readings += 1;

      return readings === 1 ? cleanWork : seen;
    },
  } as const;

  const change = toSelected(await select(request));

  assert.equal(readings, 1);
  assert.deepEqual(change.excludedLocalWork, {
    kind: "observed",
    localWork: cleanWork,
  });
});

test("a caller that changes its request later does not change the result", async () => {
  const untracked: string[] = [];
  const request = {
    kind: "branch" as const,
    head: "pinned-clips",
    observedLocalWork: { ...cleanWork, untracked },
  };
  const asked = ["notes.txt"];

  const selecting = select(request);
  const asking = select({
    kind: "branch",
    observedLocalWork: { ...cleanWork, untracked: asked },
  });
  // The selections have started, and wait for their first answer.
  untracked.push("during.txt");
  asked.push("during.txt");
  request.head = "v1";
  const change = toSelected(await selecting);
  const question = await asking;
  untracked.push("after.txt");
  asked.push("after.txt");

  assert.deepEqual(change.excludedLocalWork, {
    kind: "observed",
    localWork: cleanWork,
  });
  assert.deepEqual(question, {
    kind: "clarification",
    reason: "local-work",
    localWork: { ...cleanWork, untracked: ["notes.txt"] },
  });
});

test("a range that the caller changes later stays as it was", async () => {
  const request = {
    kind: "range" as const,
    base: "v1",
    head: "pinned-clips",
  };

  const selecting = select(request);
  request.head = "v1";

  assert.equal(
    toSelected(await selecting).comparison.head,
    toCommitId("pinned"),
  );
});

test("a branch that is not checked out here is selected right away", async () => {
  const change = toSelected(
    await select(
      { kind: "branch", head: "pinned-clips" },
      { currentBranch: "refs/heads/other" },
    ),
  );

  assert.deepEqual(change.excludedLocalWork, { kind: "not-inspected" });
});

test("a branch request takes branches only", async () => {
  const feature = createBranch(featureRef, "pinned");
  const revisions = {
    ...createAnswers().revisions,
    HEAD: [{ ...feature, ref: "HEAD" }],
    "pinned-clips~0": [{ ...feature, steps: "~0" }],
  };
  const heads = ["v1", toCommitId("pinned"), "HEAD", "pinned-clips~0"];

  const outcomes = await Promise.all([
    ...heads.map((head) => select({ kind: "branch", head }, { revisions })),
    select({ ...branchRequest, target: "v1" }, { revisions }),
  ]);

  assert.deepEqual(
    outcomes.map(toReason),
    outcomes.map(() => "not-a-branch"),
  );
});

test("a detached HEAD has no branch to review", async () => {
  const outcome = await select(branchRequest, { currentBranch: undefined });

  assert.equal(toReason(outcome), "no-current-branch");
});

test("a name with several meanings needs an answer", async () => {
  const revisions = {
    ...createAnswers().revisions,
    v1: [
      createBranch("refs/heads/v1", "split"),
      { kind: "pinned", commitId: toCommitId("first"), tag: "refs/tags/v1" },
    ],
  } as const;

  const outcome = await select(
    { kind: "range", base: "v1", head: "pinned-clips" },
    { revisions },
  );

  assert.equal(toReason(outcome), "several-matches");
});

test("an unknown revision needs an answer", async () => {
  const outcome = await select({ kind: "range", base: "v9", head: "v1" });

  assert.equal(toReason(outcome), "unknown-revision");
});

test("a name that Git moves on its own is refused before it is looked up", async () => {
  const query = createBranch("refs/heads/any", "query");
  const names = [
    "FETCH_HEAD",
    "ORIG_HEAD",
    "MERGE_HEAD",
    "CHERRY_PICK_HEAD",
    "REVERT_HEAD",
    "REBASE_HEAD",
    "BISECT_HEAD",
    "AUTO_MERGE",
  ];
  const revisions = Object.fromEntries(
    names.flatMap((name) => [
      [name, [query]],
      [`refs/heads/${name}`, [query]],
    ]),
  );

  const outcomes = await Promise.all(
    names.map((head) =>
      select({ kind: "range", base: "FETCH_HEAD", head }, { revisions }),
    ),
  );
  const full = await select(
    {
      kind: "branch",
      head: "refs/heads/FETCH_HEAD",
      target: "refs/heads/AUTO_MERGE",
    },
    { revisions },
  );

  assert.deepEqual(
    outcomes.map(toReason),
    names.map(() => "reserved-name"),
  );
  assert.equal(toReason(full), "selected");
});

test("text that is not one plain revision is refused", async () => {
  const texts = [
    "",
    "--all",
    "v1..main",
    "^main",
    "main:feed.sql",
    "main@{1}",
    "main^{tree}",
    "main\nv1",
    "main\tv1",
    "main\u007f",
    "-\u2028main",
    "main v1",
    // Half a surrogate pair, which would reach Git as another character.
    "main\ud800",
  ];

  const outcomes = await Promise.all(
    texts.map((base) => select({ kind: "range", base, head: "v1" })),
  );

  assert.deepEqual(
    outcomes.map(toReason),
    texts.map(() => "unreadable-revision"),
  );
});

test("a branch point needs one proven common ancestor", async () => {
  const split = toCommitId("split");
  const answers = [
    { commonAncestors: [split, toCommitId("other")] },
    { commonAncestors: [] },
    { commonAncestors: [], hasFullHistory: false },
    { commonAncestors: [split], hasFullHistory: false },
  ];

  const outcomes = await Promise.all(
    answers.map((changes) => select(branchRequest, changes)),
  );

  assert.deepEqual(outcomes.map(toReason), [
    "several-common-ancestors",
    "no-common-ancestor",
    "unproven-branch-point",
    "unproven-branch-point",
  ]);
});

test("history that is not full on both sides of the search proves nothing", async () => {
  const range = { kind: "range", base: "origin/main", head: "v1" } as const;
  const readings = [
    [true, true],
    [true, false],
    [false, true],
  ] as const;

  const results = await Promise.all(
    readings.map(async (answers) => {
      const inOrder = (request: ChangeRequest) => {
        const left = [...answers];

        return selectChange({
          request,
          repository: {
            ...createAnsweringRepository(createAnswers()),
            hasFullHistory: async () => left.shift() ?? false,
          },
        });
      };

      return [
        toReason(await inOrder(branchRequest)),
        toSelected(await inOrder(range)).baseRelation,
      ];
    }),
  );

  assert.deepEqual(results, [
    ["selected", "diverged"],
    ["unproven-branch-point", "unknown"],
    ["unproven-branch-point", "unknown"],
  ]);
});

test("a target that the branch already holds is a proven base", async () => {
  const change = toSelected(
    await select(branchRequest, {
      commonAncestors: [toCommitId("main")],
      hasFullHistory: false,
    }),
  );

  assert.equal(change.comparison.base, toCommitId("main"));
});

test("the same commit on both sides has nothing to review", async () => {
  const outcomes = await Promise.all([
    select({ kind: "range", base: "v1", head: "v1" }),
    select(branchRequest, { commonAncestors: [toCommitId("pinned")] }),
  ]);

  assert.deepEqual(outcomes.map(toReason), [
    "nothing-committed",
    "nothing-committed",
  ]);
});

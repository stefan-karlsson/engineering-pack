import assert from "node:assert/strict";
import { test } from "node:test";

import {
  type ChangeRequest,
  checkFreshness,
  type Freshness,
  selectChange,
} from "./index.ts";
import {
  createAnsweringRepository,
  createAnswers,
  createBranch,
  featureRef,
  mainRef,
  originRelease,
  type RepositoryAnswers,
  toCommitId,
} from "./testing/createAnsweringRepository.ts";

/** Selects a change, lets later work happen, and checks the change again. */
async function checkAfter(
  request: ChangeRequest,
  addLaterWork: (answers: RepositoryAnswers) => void,
): Promise<Freshness> {
  const answers = createAnswers();
  const repository = createAnsweringRepository(answers);
  const change = await selectChange({ request, repository });
  assert.ok(change.kind === "selected", JSON.stringify(change));

  addLaterWork(answers);

  return checkFreshness({ change, repository });
}

function toKinds(freshness: Freshness): readonly string[] {
  return freshness.kind === "current"
    ? ["current"]
    : freshness.reasons.map(({ kind }) => kind);
}

const branchRequest = {
  kind: "branch",
  isLimitedToCommits: true,
} as const satisfies ChangeRequest;

test("a change is current while nothing it depends on changes", async () => {
  const freshness = await checkAfter(branchRequest, (answers) => {
    answers.currentBranch = "refs/heads/other";
  });

  assert.deepEqual(freshness, { kind: "current" });
});

test("a moved head or target makes the change stale", async () => {
  const freshness = await checkAfter(branchRequest, ({ tips }) => {
    tips[mainRef] = toCommitId("newer main");
    tips[featureRef] = undefined;
  });

  assert.deepEqual(freshness, {
    kind: "stale",
    reasons: [
      {
        kind: "moved",
        role: "target",
        ref: mainRef,
        from: toCommitId("main"),
        to: toCommitId("newer main"),
      },
      {
        kind: "moved",
        role: "head",
        ref: featureRef,
        from: toCommitId("pinned"),
        to: undefined,
      },
    ],
  });
});

test("a moved branch is stale even when the steps give the same commit", async () => {
  const answers = createAnswers();
  const stepped = {
    ...createBranch(featureRef, "pinned"),
    steps: "~1",
    commitId: toCommitId("query"),
  };
  answers.revisions["pinned-clips~1"] = [stepped];
  const repository = createAnsweringRepository(answers);
  const change = await selectChange({
    request: { kind: "range", base: "v1", head: "pinned-clips~1" },
    repository,
  });
  assert.ok(change.kind === "selected");

  answers.tips[featureRef] = toCommitId("sibling");
  answers.revisions["pinned-clips~1"] = [
    { ...stepped, tip: toCommitId("sibling") },
  ];

  assert.deepEqual(toKinds(await checkFreshness({ change, repository })), [
    "moved",
  ]);
});

test("new evidence for another target makes an inferred one stale", async () => {
  const later = [
    { upstream: { kind: "single", branch: originRelease } },
    { defaultBranches: [] },
    { upstream: { kind: "unclear", settings: ["refs/heads/main"] } },
  ];

  const checks = await Promise.all(
    later.map((changes) =>
      checkAfter(branchRequest, (answers) => Object.assign(answers, changes)),
    ),
  );

  assert.deepEqual(
    checks.flatMap((freshness) =>
      freshness.kind === "stale"
        ? freshness.reasons.map(
            (reason) =>
              reason.kind === "needs-an-answer" && reason.question.reason,
          )
        : [],
    ),
    ["unclear-target", "missing-target", "unclear-target"],
  );
});

test("another single target makes an inferred one stale", async () => {
  const freshness = await checkAfter(branchRequest, (answers) => {
    answers.defaultBranches = [originRelease];
    answers.revisions[originRelease.ref] = [
      createBranch(originRelease.ref, "main"),
    ];
  });

  assert.deepEqual(toKinds(freshness), ["selects-another-change"]);
});

test("new evidence does not touch a named target", async () => {
  const freshness = await checkAfter(
    { ...branchRequest, target: "origin/main" },
    (answers) => {
      answers.upstream = { kind: "single", branch: originRelease };
      answers.defaultBranches = [];
    },
  );

  assert.deepEqual(freshness, { kind: "current" });
});

test("a branch point that changes or loses its proof is stale", async () => {
  const deepened = await checkAfter(branchRequest, (answers) => {
    answers.commonAncestors = [toCommitId("closer")];
  });
  const cut = await checkAfter(branchRequest, (answers) => {
    answers.hasFullHistory = false;
  });

  assert.deepEqual(toKinds(deepened), ["selects-another-change"]);
  assert.deepEqual(toKinds(cut), ["needs-an-answer"]);
});

test("the name as written is looked up again, not the branch it gave", async () => {
  const tag = {
    kind: "pinned",
    commitId: toCommitId("query"),
    tag: "refs/tags/pinned-clips",
  } as const;
  const requests: readonly ChangeRequest[] = [
    { ...branchRequest, head: "pinned-clips" },
    { kind: "range", base: "v1", head: "pinned-clips" },
  ];

  const checks = await Promise.all(
    requests.map((request) =>
      checkAfter(request, ({ revisions }) => {
        revisions["pinned-clips"] = [createBranch(featureRef, "pinned"), tag];
      }),
    ),
  );

  assert.deepEqual(checks.map(toKinds), [
    ["needs-an-answer"],
    ["needs-an-answer"],
  ]);
});

test("a target seen elsewhere in the second reading makes it stale", async () => {
  const answers = createAnswers();
  const repository = createAnsweringRepository(answers);
  const change = await selectChange({ request: branchRequest, repository });
  assert.ok(change.kind === "selected");

  // The tips still read as before, as when a branch moves away and back.
  answers.revisions[mainRef] = [createBranch(mainRef, "newer main")];

  assert.deepEqual(toKinds(await checkFreshness({ change, repository })), [
    "selects-another-change",
  ]);
});

test("a branch that moves at the end of the check makes it stale", async () => {
  const answers = createAnswers();
  const repository = createAnsweringRepository(answers);
  const change = await selectChange({ request: branchRequest, repository });
  assert.ok(change.kind === "selected");

  const freshness = await checkFreshness({
    change,
    repository: {
      ...repository,
      listCommonAncestors: async (pair) => {
        answers.tips[mainRef] = toCommitId("newer main");

        return repository.listCommonAncestors(pair);
      },
    },
  });

  assert.deepEqual(toKinds(freshness), ["moved"]);
});

test("a move after the last reading shows in the next check only", async () => {
  const answers = createAnswers();
  const repository = createAnsweringRepository(answers);
  const change = await selectChange({ request: branchRequest, repository });
  assert.ok(change.kind === "selected");
  let readings = 0;
  const movesLate = {
    ...repository,
    findTip: async (ref: string) => {
      const tip = await repository.findTip(ref);
      readings += ref === mainRef ? 1 : 0;
      if (readings === 2) {
        answers.tips[mainRef] = toCommitId("newer main");
      }

      return tip;
    },
  };

  const first = await checkFreshness({ change, repository: movesLate });
  const next = await checkFreshness({ change, repository });

  // The check is an observation, not a lock.
  assert.deepEqual([toKinds(first), toKinds(next)], [["current"], ["moved"]]);
});

test("a detached HEAD that a branch picks up stays current", async () => {
  const answers = createAnswers({
    currentBranch: undefined,
    revisions: {
      ...createAnswers().revisions,
      HEAD: [createBranch("HEAD", "pinned")],
    },
  });
  answers.tips.HEAD = toCommitId("pinned");
  const repository = createAnsweringRepository(answers);
  const change = await selectChange({
    request: { kind: "range", base: "v1", head: "HEAD" },
    repository,
  });
  assert.ok(change.kind === "selected");

  answers.revisions.HEAD = [createBranch("refs/heads/new", "pinned")];

  assert.deepEqual(await checkFreshness({ change, repository }), {
    kind: "current",
  });
});

test("historical commits and tags stay pinned when everything changes", async () => {
  const freshness = await checkAfter(
    { kind: "range", base: "v1", head: toCommitId("pinned") },
    (answers) => {
      answers.revisions = {};
      answers.tips = {};
      answers.commonAncestors = [];
      answers.hasFullHistory = false;
    },
  );

  assert.deepEqual(freshness, { kind: "current" });
});

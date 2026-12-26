import assert from "node:assert/strict";

import {
  type ChangeRequest,
  checkFreshness,
  type Repository,
} from "../../index.ts";
import type { History } from "../history/createHistory.ts";
import {
  committedBranch,
  type Scenario,
  selectChangeIn,
  toKinds,
} from "./Scenario.ts";

const mainRef = "refs/remotes/origin/main";
const featureRef = "refs/heads/pinned-clips";

export const freshnessScenarios: readonly Scenario[] = [
  {
    name: "a moved target is stale, even with the same branch point",
    run: async (history) => {
      const { ids } = history;
      assert.deepEqual(await checkAfter(history, committedBranch), ["current"]);
      assert.deepEqual(
        await checkAfter(history, committedBranch, () =>
          history.point(mainRef, "nextMain"),
        ),
        ["moved"],
      );

      // The new target still leads to the same comparison.
      const again = await selectChangeIn(history, committedBranch);
      assert.equal(again.comparison.base, ids.split);
    },
  },
  {
    name: "a target that moves during the check is stale",
    run: async (history) => {
      const change = await selectChangeIn(history, committedBranch);
      const moments: readonly (keyof Repository)[] = [
        "findUpstream",
        "listCommonAncestors",
      ];

      for (const moment of moments) {
        await history.point(mainRef, "main");
        const repository = moveDuring(history.repository, moment, () =>
          history.point(mainRef, "nextMain"),
        );

        assert.notDeepEqual(
          toKinds(await checkFreshness({ change, repository })),
          ["current"],
        );
      }
    },
  },
  {
    name: "a branch that moves is stale, even when the steps end alike",
    run: async (history) => {
      const request: ChangeRequest = {
        kind: "range",
        base: history.ids.first,
        head: "pinned-clips~1",
      };

      assert.deepEqual(
        await checkAfter(history, request, () =>
          history.point(featureRef, "sibling"),
        ),
        ["moved"],
      );
      assert.deepEqual(
        await checkAfter(history, request, () => history.removeRef(featureRef)),
        ["moved"],
      );
    },
  },
  {
    name: "a short name that gains a second meaning needs an answer",
    run: async (history) => {
      const requests: readonly ChangeRequest[] = [
        { kind: "branch", head: "pinned-clips", isLimitedToCommits: true },
        { kind: "range", base: "origin/main", head: "pinned-clips" },
      ];
      for (const request of requests) {
        assert.deepEqual(
          await checkAfter(history, request, () =>
            history.point("refs/tags/pinned-clips", "sibling"),
          ),
          ["several-matches"],
        );
        await history.removeRef("refs/tags/pinned-clips");
      }
    },
  },
  {
    name: "another default branch makes a worked-out target stale",
    run: async (history) => {
      await history.point("refs/remotes/origin/release", "main");
      const toRelease = async () => {
        history.git(
          "symbolic-ref",
          "refs/remotes/origin/HEAD",
          "refs/remotes/origin/release",
        );
      };
      const named = { ...committedBranch, target: "origin/main" };

      assert.deepEqual(
        [
          await checkAfter(history, committedBranch, toRelease),
          await checkAfter(history, named, toRelease),
        ],
        [["selects-another-change"], ["current"]],
      );
    },
  },
  {
    name: "a checkout of another branch leaves the change current",
    run: async (history) => {
      await history.point("refs/heads/other", "sibling");

      assert.deepEqual(
        await checkAfter(
          history,
          { ...committedBranch, head: "HEAD" },
          async () => {
            history.git("symbolic-ref", "HEAD", "refs/heads/other");
          },
        ),
        ["current"],
      );
    },
  },
  {
    name: "a detached HEAD is stale once it points elsewhere",
    run: async (history) => {
      const request: ChangeRequest = {
        kind: "range",
        base: history.ids.first,
        head: "HEAD",
      };
      await history.point("HEAD", "pinned");

      assert.deepEqual(
        [
          await checkAfter(history, request),
          await checkAfter(history, request, () =>
            history.point("HEAD", "nextPinned"),
          ),
        ],
        [["current"], ["moved"]],
      );
    },
  },
  {
    name: "commit ids and tags stay current when everything moves",
    run: async (history) => {
      await history.point("refs/tags/v1", "first");
      const request: ChangeRequest = {
        kind: "range",
        base: "v1",
        head: history.ids.pinned,
      };

      assert.deepEqual(
        await checkAfter(history, request, async () => {
          await history.point("refs/tags/v1", "side");
          await history.point(featureRef, "sibling");
          await history.point(mainRef, "nextMain");
        }),
        ["current"],
      );
    },
  },
];

async function checkAfter(
  history: History,
  request: ChangeRequest,
  addLaterWork: () => Promise<void> = async () => {},
): Promise<readonly string[]> {
  const change = await selectChangeIn(history, request);
  await addLaterWork();

  return toKinds(
    await checkFreshness({ change, repository: history.repository }),
  );
}

/** Lets a move happen once, right before the given question is answered. */
function moveDuring(
  repository: Repository,
  moment: keyof Repository,
  move: () => Promise<void>,
): Repository {
  return new Proxy(repository, {
    get: (target, name, receiver) => {
      const answer = Reflect.get(target, name, receiver);

      return name === moment
        ? async (...parameters: readonly unknown[]) => {
            await move();

            return Reflect.apply(answer, target, parameters);
          }
        : answer;
    },
  });
}

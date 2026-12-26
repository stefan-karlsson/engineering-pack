import assert from "node:assert/strict";

import { rm } from "node:fs/promises";
import { join } from "node:path";

import { readControl, runControl } from "../testing/disposableFolder.ts";
import { assertSameAnswer } from "../testing/history/assertSameAnswer.ts";
import { type CommitName, commitNames } from "../testing/history/clipFeed.ts";
import { type History, writeInside } from "../testing/history/createHistory.ts";
import { expectedIds } from "../testing/history/expectedIds.ts";
import { simulateCommits } from "../testing/history/simulateCommits.ts";
import type { Scenario } from "../testing/scenarios/Scenario.ts";

/** These need real commits, so they run in the acceptance command only. */
export const ancestryScenarios: readonly Scenario[] = [
  {
    name: "the stored commits have the expected ids and pass a strict check",
    run: async (history) => {
      assert.deepEqual(history.ids, expectedIds[history.format]);
      history.git("fsck", "--strict", ...Object.values(history.ids));
    },
  },
  {
    name: "the simulation used in the other tests agrees with Git",
    run: async (history) => {
      const { ids } = history;
      const pairs = commitNames.flatMap((one) =>
        commitNames.map((other) => [one, other] as const),
      );

      for (const cut of [undefined, "trunk", "side", "query"] as const) {
        await cutHistory(history, cut);
        for (const [one, other] of pairs) {
          await assertGitAgrees(history, [
            "merge-base",
            "--all",
            ids[one],
            ids[other],
          ]);
        }
        for (const steps of ["~1", "~2", "^1", "^2", "^2~1", "^0", "~9"]) {
          await assertGitAgrees(history, toQuestion(history, "main", steps));
        }
      }
    },
  },
  {
    name: "grafts do not change the branch point",
    run: async (history) => {
      const { ids, gitFolder, folder } = history;
      await writeInside(gitFolder, "info/grafts", `${ids.trunk}\n`);
      const pair = { base: ids.main, head: ids.pinned };

      // Control: a plain Git command follows the graft to an older commit.
      const output = readControl({
        folder,
        parameters: ["merge-base", "--all", pair.base, pair.head],
      });

      assert.equal(output.trim(), ids.first);
      assert.deepEqual(await history.repository.listCommonAncestors(pair), [
        ids.split,
      ]);
    },
  },
];

function toQuestion(
  history: History,
  name: CommitName,
  steps: string,
): readonly string[] {
  return [
    "rev-parse",
    "--verify",
    "--quiet",
    "--end-of-options",
    `${history.ids[name]}${steps}^{commit}`,
  ];
}

async function assertGitAgrees(
  history: History,
  parameters: readonly string[],
): Promise<void> {
  const { folder, graph, gitFolder } = history;
  assertSameAnswer({
    simulated: await simulateCommits({
      graph,
      gitFolder,
      parameters,
      findObject: async (name) => name,
    }),
    real: runControl({ folder, parameters }),
  });
}

/** Git takes even an empty list of cuts for a shallow clone. */
async function cutHistory(
  { gitFolder, ids }: History,
  cut: CommitName | undefined,
): Promise<void> {
  if (cut === undefined) {
    await rm(join(gitFolder, "shallow"), { force: true });
    return;
  }

  await writeInside(gitFolder, "shallow", `${ids[cut]}\n`);
}

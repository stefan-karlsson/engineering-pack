import { suite, test } from "node:test";

import type { Scenario } from "../scenarios/Scenario.ts";
import { type CommitKind, objectFormats } from "./computeObjects.ts";
import { createHistory } from "./createHistory.ts";

/** Runs each scenario in a repository of its own, for both object formats. */
export function addScenarioTests(input: {
  readonly kind: CommitKind;
  readonly scenarios: readonly Scenario[];
}): void {
  const { kind, scenarios } = input;
  const label = kind === "commit" ? "real commits" : "simulated commits";
  suite(`with ${label}`, { concurrency: 4 }, () => {
    for (const format of objectFormats) {
      for (const { name, run } of scenarios) {
        test(`${format}: ${name}`, async () => {
          await using history = await createHistory({ format, kind });
          await run(history);
        });
      }
    }
  });
}

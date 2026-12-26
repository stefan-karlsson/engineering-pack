import assert from "node:assert/strict";
import { test } from "node:test";

import { addScenarioTests } from "../testing/history/addScenarioTests.ts";
import { objectFormats } from "../testing/history/computeObjects.ts";
import { branchScenarios } from "../testing/scenarios/branchScenarios.ts";
import { checkoutScenarios } from "../testing/scenarios/checkoutScenarios.ts";
import { entryScenarios } from "../testing/scenarios/entryScenarios.ts";
import { freshnessScenarios } from "../testing/scenarios/freshnessScenarios.ts";
import { nameScenarios } from "../testing/scenarios/nameScenarios.ts";
import { ancestryScenarios } from "./ancestryScenarios.ts";

/**
 * Real commits are the only proof that Git follows parents, cuts a shallow
 * history and finds common ancestors the way this code expects. Making them,
 * even in a disposable repository, is allowed for this command only, and only
 * when it is asked for. Otherwise the command fails and says what is missing.
 * It never skips.
 */
const areCommitsApproved = process.env.ALLOW_FIXTURE_COMMITS === "yes";

const scenarios = [
  ...ancestryScenarios,
  ...nameScenarios,
  ...branchScenarios,
  ...entryScenarios,
  ...freshnessScenarios,
  ...checkoutScenarios,
];

if (areCommitsApproved) {
  addScenarioTests({ kind: "commit", scenarios });
} else {
  for (const format of objectFormats) {
    test(`${format}: the selection works with real commits`, () => {
      assert.fail(
        `Missing evidence: ${scenarios.length} scenarios have not run with real ${format} commits. They make invented commits in private temporary repositories. If you may do that, run this command with ALLOW_FIXTURE_COMMITS=yes.`,
      );
    });
  }
}

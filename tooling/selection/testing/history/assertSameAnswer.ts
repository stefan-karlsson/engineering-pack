import assert from "node:assert/strict";

import type { ControlRun } from "../disposableFolder.ts";

export interface AssertSameAnswerInput {
  /** The simulated output. Empty text means that nothing was found. */
  readonly simulated: string | undefined;
  /** The same question, answered by the real Git. */
  readonly real: ControlRun;
}

/** What Git ends with when it finds no ancestor or no such commit. */
const foundNothingExitCode = 1;

/**
 * Compares a simulated answer with one from Git. Git says "nothing found" with
 * exit code 1. A command that was stopped or failed has no output either, but
 * that is no answer.
 */
export function assertSameAnswer(input: AssertSameAnswerInput): void {
  const { simulated, real } = input;
  assert.ok(simulated !== undefined, "The simulation has no answer.");
  assert.ok(real.kind === "ended", "Git ran out of time and gave no answer.");
  assert.equal(
    real.exitCode,
    simulated === "" ? foundNothingExitCode : 0,
    `Git ended with ${real.exitCode}: ${real.errorText}`,
  );
  assert.deepEqual(toSortedLines(real.output), toSortedLines(simulated));
}

function toSortedLines(text: string): readonly string[] {
  return text.split("\n").sort();
}

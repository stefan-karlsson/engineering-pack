import assert from "node:assert/strict";

import {
  type ChangeRequest,
  type Freshness,
  type SelectedChange,
  type SelectionOutcome,
  selectChange,
} from "../../index.ts";
import type { History } from "../history/createHistory.ts";

/** One thing the selection must do in a repository with the invented history. */
export interface Scenario {
  readonly name: string;
  readonly run: (history: History) => Promise<void>;
}

/** A branch request that asks for the committed work only. */
export const committedBranch = {
  kind: "branch",
  isLimitedToCommits: true,
} as const satisfies ChangeRequest;

export function select(
  history: History,
  request: ChangeRequest,
): Promise<SelectionOutcome> {
  return selectChange({ request, repository: history.repository });
}

export async function selectChangeIn(
  history: History,
  request: ChangeRequest,
): Promise<SelectedChange> {
  return toSelected(await select(history, request));
}

export function toSelected(outcome: SelectionOutcome): SelectedChange {
  assert.ok(outcome.kind === "selected", JSON.stringify(outcome));

  return outcome;
}

/** Shortens an outcome to the reason of the question, or `selected`. */
export function toReason(outcome: SelectionOutcome): string {
  return outcome.kind === "clarification" ? outcome.reason : outcome.kind;
}

/** Shortens a check to `current`, or to the kinds of its reasons. */
export function toKinds(freshness: Freshness): readonly string[] {
  return freshness.kind === "current"
    ? ["current"]
    : freshness.reasons.map((reason) =>
        reason.kind === "needs-an-answer"
          ? reason.question.reason
          : reason.kind,
      );
}

/** Selects the head of a range, to see which commit a name means. */
export async function findMeaning(
  history: History,
  written: string,
): Promise<string> {
  const outcome = await select(history, {
    kind: "range",
    base: history.ids.otherFirst,
    head: written,
  });

  return outcome.kind === "selected" ? outcome.comparison.head : outcome.reason;
}

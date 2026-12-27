import { isDeepStrictEqual } from "node:util";
import type { z } from "zod";
import type { Applicability } from "./assessEvidence.ts";
import {
  type CheckObligation,
  type CheckRun,
  hasEquivalentObligation,
  observedOutcome,
} from "./checkEvidence.ts";
import {
  assessUnrelatedFailure,
  type CheckSnapshots,
  hasLinkedRun,
  isHeadRun,
  type UnrelatedAssessment,
} from "./explainFailure.ts";
import { type Fault, toFindingSha256 } from "./Finding.ts";

export type ReviewCheck = CheckObligation;
export type CheckObservation = Readonly<z.infer<typeof CheckRun>>;

export interface Observations {
  readonly sourceStatus?: "unavailable" | "malformed";
  readonly entries: readonly CheckObservation[];
  readonly invalidNames: readonly string[];
  readonly invalidBaseNames?: readonly string[];
  readonly hasInvalidEntries: boolean;
  readonly hasUnidentifiedEntries: boolean;
}

export function hasWellFormedHeadObservations(
  observations: Observations | undefined,
): boolean {
  return (
    observations !== undefined &&
    observations.invalidNames.length === 0 &&
    !observations.hasUnidentifiedEntries
  );
}

type PlanChange =
  | "unchanged"
  | "added"
  | "removed"
  | "obligation-changed"
  | "unplanned"
  | "unverified";
type Status =
  | "passed"
  | "failed"
  | "missing"
  | "skipped"
  | "interrupted"
  | "incomplete"
  | "claimed"
  | "stale"
  | "invalid"
  | "duplicate"
  | "conflicting";
type ObservationIssue = "invalid" | "duplicate" | "conflicting";

interface ObservationProblem {
  readonly kind: ObservationIssue;
  readonly runIds: readonly string[];
}

export interface AssessedCheck {
  readonly name: string;
  readonly wasRequired: boolean | undefined;
  readonly isRequired: boolean | undefined;
  readonly recordedObligation: ReviewCheck | undefined;
  readonly currentObligation: ReviewCheck | undefined;
  readonly recordedRuns: readonly PresentedRun[];
  readonly currentRuns: readonly PresentedRun[];
  readonly planChange: PlanChange;
  readonly status: Status;
  readonly recorded: CheckObservation | undefined;
  readonly current: CheckObservation | undefined;
  readonly recordedProblem: ObservationProblem | undefined;
  readonly currentProblem: ObservationProblem | undefined;
  readonly hasConfirmedFailure: boolean;
  readonly isSettled: boolean;
  readonly nextStep: string | undefined;
}

interface PresentedRun {
  readonly observation: CheckObservation;
  readonly isLinked: boolean;
}

interface AssessCheckInput extends CheckSnapshots {
  readonly name: string;
  readonly applicability: Applicability;
  readonly recordedCheck: ReviewCheck | undefined;
  readonly currentCheck: ReviewCheck | undefined;
  readonly hasCurrentPlan: boolean;
  readonly currentFaults: readonly Fault[];
}

export type FailureExplanation =
  | { readonly kind: "finding" }
  | {
      readonly kind: "unrelated";
      readonly assessment: UnrelatedAssessment;
      readonly isAuthorized: boolean;
    };

export function assessCheck(input: AssessCheckInput) {
  const {
    name,
    applicability,
    inputSha256,
    currentChecks,
    recordedChecks,
    currentCheck,
    recordedCheck,
  } = input;
  const recorded = inspectObservation(recordedChecks, input);
  const current = inspectObservation(currentChecks, input);
  const planChange = getPlanChange(input);
  const conflict = findRunConflict(input);
  const issue =
    conflict?.kind ?? current.problem?.kind ?? recorded.problem?.kind;
  const failedRun =
    current.observation?.outcome === "failed" &&
    current.observation.source !== "claimed"
      ? current.observation
      : undefined;
  const failure =
    failedRun &&
    recorded.observation &&
    sameObservation(failedRun, recorded.observation)
      ? failedRun.failureEvidence
      : undefined;
  const unrelated =
    failure?.kind === "unrelated" && failedRun
      ? assessUnrelatedFailure(failedRun, input)
      : undefined;
  const hasVerifiedUnrelatedCause =
    unrelated?.kind === "support" &&
    unrelated.checks.every(({ status }) => status === "verified");
  const canAcceptException =
    currentCheck?.allowsUnrelatedFailure === true &&
    recordedCheck?.allowsUnrelatedFailure === true;
  const hasApprovedException = canAcceptException && hasVerifiedUnrelatedCause;
  const isNonFailingOptional =
    currentCheck?.isRequired === false &&
    planChange === "unchanged" &&
    !current.hasFailure &&
    !recorded.hasFailure;
  const hasConfirmedFailure =
    issue === undefined &&
    applicability === "current" &&
    recordedCheck?.mustPass === true &&
    currentCheck?.mustPass === true &&
    current.observation?.outcome === "failed" &&
    current.observation.source !== "claimed" &&
    !hasApprovedException;
  const status =
    issue ??
    getStatus({
      recorded: recorded.observation,
      current: current.observation,
      planChange,
      applicability,
      canSkip:
        isNonFailingOptional &&
        hasWellFormedHeadObservations(currentChecks) &&
        hasWellFormedHeadObservations(recordedChecks),
    });
  const hasLinkedFinding =
    failure?.kind === "reported finding" &&
    input.currentFaults.some(
      (finding) =>
        toFindingSha256({ inputSha256, finding }) === failure.findingSha256,
    );
  const isExplainedFailure =
    hasApprovedException ||
    (currentCheck?.isRequired === false && hasVerifiedUnrelatedCause) ||
    hasLinkedFinding;
  const isSettled =
    status === "passed" ||
    status === "skipped" ||
    (applicability === "current" &&
      isNonFailingOptional &&
      (status === "interrupted" ||
        status === "incomplete" ||
        status === "claimed" ||
        status === "duplicate" ||
        status === "conflicting")) ||
    (status === "failed" && isExplainedFailure);

  const assessment = {
    name,
    wasRequired: recordedCheck?.isRequired,
    isRequired: currentCheck?.isRequired,
    recordedObligation: recordedCheck,
    currentObligation: currentCheck,
    recordedRuns: recorded.runs,
    currentRuns: current.runs,
    planChange,
    status,
    recorded: recorded.observation,
    current: current.observation,
    recordedProblem: conflict ?? recorded.problem,
    currentProblem: conflict ?? current.problem,
    hasConfirmedFailure,
    isSettled,
  };
  const explanation: FailureExplanation | undefined = hasLinkedFinding
    ? { kind: "finding" }
    : unrelated && (canAcceptException || currentCheck?.isRequired === false)
      ? {
          kind: "unrelated",
          assessment: unrelated,
          isAuthorized: canAcceptException,
        }
      : undefined;

  return {
    check: { ...assessment, nextStep: getCheckNextStep(assessment) },
    explanation,
  };
}

function getPlanChange({
  hasCurrentPlan,
  recordedCheck,
  currentCheck,
}: AssessCheckInput): PlanChange {
  if (!hasCurrentPlan) {
    return "unverified";
  }
  if (!recordedCheck) {
    return currentCheck ? "added" : "unplanned";
  }
  if (!currentCheck) {
    return "removed";
  }

  return hasEquivalentObligation(recordedCheck, currentCheck)
    ? "unchanged"
    : "obligation-changed";
}

interface InspectedObservation {
  readonly observation?: CheckObservation | undefined;
  readonly problem?: ObservationProblem;
  readonly hasFailure: boolean;
  readonly runs: readonly PresentedRun[];
}

function inspectObservation(
  observations: Observations | undefined,
  input: AssessCheckInput,
): InspectedObservation {
  const { name } = input;
  const entries =
    observations?.entries.filter((item) => item.name === name) ?? [];
  const runs = entries.map((observation) => ({
    observation,
    isLinked: hasLinkedRun(observation, input),
  }));
  const matches = entries.filter(isHeadRun);
  const [first, second] = matches;
  if (observations?.invalidNames.includes(name)) {
    return {
      problem: { kind: "invalid", runIds: matches.map(({ runId }) => runId) },
      hasFailure: matches.some(({ outcome }) => outcome === "failed"),
      runs,
    };
  }
  if (first && second) {
    return {
      problem: {
        kind: matches.every((entry) => sameObservation(first, entry))
          ? "duplicate"
          : "conflicting",
        runIds: [...new Set(matches.map(({ runId }) => runId))],
      },
      hasFailure: matches.some(({ outcome }) => outcome === "failed"),
      runs,
    };
  }

  return {
    observation: first && hasLinkedRun(first, input) ? first : undefined,
    hasFailure: first?.outcome === "failed",
    runs,
  };
}

interface CheckStatusInput {
  readonly recorded: CheckObservation | undefined;
  readonly current: CheckObservation | undefined;
  readonly planChange: PlanChange;
  readonly applicability: Applicability;
  readonly canSkip: boolean;
}

function getStatus({
  recorded,
  current,
  planChange,
  applicability,
  canSkip,
}: CheckStatusInput): Status {
  if (
    applicability === "current" &&
    canSkip &&
    planChange === "unchanged" &&
    (!current || !recorded || !sameObservation(recorded, current))
  ) {
    return "skipped";
  }
  if (!recorded || !current || applicability === "unverified") {
    return "missing";
  }
  if (applicability === "stale" || !sameRunResult(recorded, current)) {
    return "stale";
  }

  return observedOutcome(current);
}

export function isObservationProblem(
  status: Status,
): status is ObservationIssue {
  return (
    status === "duplicate" || status === "conflicting" || status === "invalid"
  );
}

function findRunConflict(
  input: AssessCheckInput,
): ObservationProblem | undefined {
  const { name, recordedChecks, currentChecks } = input;
  const isBound = (entry: CheckObservation) =>
    entry.name === name && isHeadRun(entry) && hasLinkedRun(entry, input);
  const before = recordedChecks.entries.filter(isBound);
  const now = currentChecks?.entries.filter(isBound) ?? [];
  const conflicts = before.filter((entry) =>
    now.some(
      (other) => other.runId === entry.runId && !sameRunResult(entry, other),
    ),
  );
  if (conflicts.length === 0) {
    return undefined;
  }

  return {
    kind: "conflicting",
    runIds: [...new Set(conflicts.map(({ runId }) => runId))].toSorted(),
  };
}

function sameRunResult(
  first: CheckObservation,
  second: CheckObservation,
): boolean {
  if (first.outcome === "failed" && second.outcome === "failed") {
    const {
      failureEvidence: _firstExplanation,
      failureSha256: _firstFingerprint,
      ...firstResult
    } = first;
    const {
      failureEvidence: _secondExplanation,
      failureSha256: _secondFingerprint,
      ...secondResult
    } = second;
    return sameObservation(firstResult, secondResult);
  }

  return sameObservation(first, second);
}

function sameObservation(first: CheckObservation, second: CheckObservation) {
  return isDeepStrictEqual(first, second);
}

type NextStepInput = Pick<
  AssessedCheck,
  "name" | "status" | "planChange" | "isSettled" | "hasConfirmedFailure"
>;

export function getCheckNextStep({
  name,
  status,
  planChange,
  hasConfirmedFailure,
  isSettled,
}: NextStepInput) {
  if (hasConfirmedFailure) {
    return `Address the current failure in ${name} and verify again.`;
  }
  if (isObservationProblem(status)) {
    return `Ask the verifier to reconcile the ${status} observations for ${name} into one valid result.`;
  }
  if (planChange === "unverified") {
    return `Restore the authoritative check plan and verify the obligation for ${name}.`;
  }
  if (planChange !== "unchanged") {
    return `Reconcile ${name} with the current check plan and record the review again.`;
  }
  if (status === "failed" && !isSettled) {
    return `Ask the verifier to explain the failure in ${name} with linked evidence.`;
  }
  if (!isSettled) {
    return `Obtain a current, bound result for ${name} and record the review again.`;
  }

  return undefined;
}

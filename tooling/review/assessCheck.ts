import type { Applicability } from "./assessEvidence.ts";

export interface ReviewCheck {
  readonly name: string;
  readonly isRequired: boolean;
}

export interface CheckObservation {
  readonly name: string;
  readonly inputSha256: string;
  readonly runId: string;
  readonly outcome: "passed" | "failed";
  readonly detail: string;
}

export interface Observations {
  readonly entries: readonly CheckObservation[];
  readonly invalidNames: readonly string[];
  readonly hasInvalidEntries: boolean;
  readonly hasUnidentifiedEntries: boolean;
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
  readonly planChange: PlanChange;
  readonly status: Status;
  readonly recorded: CheckObservation | undefined;
  readonly current: CheckObservation | undefined;
  readonly recordedProblem: ObservationProblem | undefined;
  readonly currentProblem: ObservationProblem | undefined;
  readonly hasConfirmedFailure: boolean;
  readonly nextStep: string | undefined;
}

interface AssessCheckInput {
  readonly name: string;
  readonly applicability: Applicability;
  readonly inputSha256: string;
  readonly recordedCheck: ReviewCheck | undefined;
  readonly currentCheck: ReviewCheck | undefined;
  readonly hasCurrentPlan: boolean;
  readonly recordedChecks: Observations;
  readonly currentChecks: Observations | undefined;
}

export function assessCheck(input: AssessCheckInput): AssessedCheck {
  const {
    name,
    applicability,
    inputSha256,
    currentChecks,
    recordedChecks,
    currentCheck,
    recordedCheck,
  } = input;
  const recorded = inspectObservation(recordedChecks, name, inputSha256);
  const current = inspectObservation(currentChecks, name, inputSha256);
  const planChange = getPlanChange(input);
  const conflict = findRunConflict({
    name,
    inputSha256,
    recordedChecks,
    currentChecks,
  });
  const issue =
    conflict?.kind ?? current.problem?.kind ?? recorded.problem?.kind;
  const hasConfirmedFailure =
    issue === undefined &&
    applicability === "current" &&
    recordedCheck !== undefined &&
    currentCheck !== undefined &&
    current.observation?.outcome === "failed";
  const status =
    issue ??
    getStatus({
      recorded: recorded.observation,
      current: current.observation,
      planChange,
      applicability,
      canSkip:
        currentCheck?.isRequired === false &&
        currentChecks?.hasInvalidEntries === false &&
        !recordedChecks.hasInvalidEntries &&
        !current.hasEntry &&
        !recorded.hasEntry,
    });

  return {
    name,
    wasRequired: recordedCheck?.isRequired,
    isRequired: currentCheck?.isRequired,
    planChange,
    status,
    recorded: recorded.observation,
    current: current.observation,
    recordedProblem: conflict ?? recorded.problem,
    currentProblem: conflict ?? current.problem,
    hasConfirmedFailure,
    nextStep: getNextStep({
      name,
      status,
      planChange,
      hasCurrentFailure: hasConfirmedFailure,
    }),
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

  return recordedCheck.isRequired === currentCheck.isRequired
    ? "unchanged"
    : "obligation-changed";
}

interface InspectedObservation {
  readonly observation?: CheckObservation | undefined;
  readonly problem?: ObservationProblem;
  readonly hasEntry: boolean;
}

function inspectObservation(
  observations: Observations | undefined,
  name: string,
  inputSha256: string,
): InspectedObservation {
  const matches =
    observations?.entries.filter((item) => item.name === name) ?? [];
  const [first, second] = matches;
  if (observations?.invalidNames.includes(name)) {
    return {
      problem: { kind: "invalid", runIds: matches.map(({ runId }) => runId) },
      hasEntry: true,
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
      hasEntry: true,
    };
  }

  return {
    observation: first?.inputSha256 === inputSha256 ? first : undefined,
    hasEntry: first !== undefined,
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
  if (!recorded || !current || applicability === "unverified") {
    return canSkip && planChange === "unchanged" ? "skipped" : "missing";
  }
  if (applicability === "stale" || !sameObservation(recorded, current)) {
    return "stale";
  }

  return current.outcome;
}

type RunConflictInput = Pick<
  AssessCheckInput,
  "name" | "inputSha256" | "recordedChecks" | "currentChecks"
>;

function findRunConflict(
  input: RunConflictInput,
): ObservationProblem | undefined {
  const { name, inputSha256, recordedChecks, currentChecks } = input;
  const isBound = (entry: CheckObservation) =>
    entry.name === name && entry.inputSha256 === inputSha256;
  const before = recordedChecks.entries.filter(isBound);
  const now = currentChecks?.entries.filter(isBound) ?? [];
  const conflicts = before.filter((entry) =>
    now.some(
      (other) => other.runId === entry.runId && !sameObservation(entry, other),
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

function sameObservation(first: CheckObservation, second: CheckObservation) {
  return (
    first.inputSha256 === second.inputSha256 &&
    first.runId === second.runId &&
    first.outcome === second.outcome &&
    first.detail === second.detail
  );
}

type NextStepInput = Pick<AssessedCheck, "name" | "status" | "planChange"> & {
  readonly hasCurrentFailure: boolean;
};

function getNextStep({
  name,
  status,
  planChange,
  hasCurrentFailure,
}: NextStepInput) {
  if (hasCurrentFailure) {
    return `Address the current failure in ${name} and verify again.`;
  }
  if (
    status === "duplicate" ||
    status === "conflicting" ||
    status === "invalid"
  ) {
    return `Ask the verifier to reconcile the ${status} observations for ${name} into one valid result.`;
  }
  if (planChange === "unverified") {
    return `Restore the authoritative check plan and verify the obligation for ${name}.`;
  }
  if (planChange !== "unchanged") {
    return `Reconcile ${name} with the current check plan and record the review again.`;
  }
  if (status === "stale" || status === "missing") {
    return `Obtain a current, bound result for ${name} and record the review again.`;
  }

  return undefined;
}

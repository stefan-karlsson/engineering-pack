import { isDeepStrictEqual } from "node:util";
import type {
  CheckObservation,
  Observations,
  ReviewCheck,
} from "./assessCheck.ts";
import { hasEquivalentObligation, observedOutcome } from "./checkEvidence.ts";

type Failure = Extract<CheckObservation, { outcome: "failed" }>;

export interface CheckSnapshots {
  readonly comparison: { readonly base: string; readonly head: string };
  readonly inputSha256: string;
  readonly recordedPlan: readonly ReviewCheck[];
  readonly currentPlan: readonly ReviewCheck[] | undefined;
  readonly recordedChecks: Observations;
  readonly currentChecks: Observations | undefined;
}

export function isHeadRun(run: CheckObservation): boolean {
  return run.side !== "base";
}

export function hasLinkedRun(
  run: CheckObservation,
  snapshot: CheckSnapshots,
): boolean {
  return (
    run.inputSha256 === snapshot.inputSha256 &&
    (isHeadRun(run)
      ? run.revision === undefined || run.revision === snapshot.comparison.head
      : run.revision === snapshot.comparison.base)
  );
}

type HeadPassStatus =
  | "verified"
  | "reused"
  | "claimed"
  | "failed"
  | "interrupted"
  | "incomplete"
  | "unlinked"
  | "missing-revision";

export type SupportingCheck =
  | {
      readonly name: string;
      readonly status:
        | "plan"
        | "pass-needed"
        | "records-differ"
        | "reused"
        | "verified";
    }
  | {
      readonly name: string;
      readonly status: "run-replaced";
      readonly replacement: HeadPassStatus;
    };

export type UnrelatedAssessment =
  | {
      readonly kind:
        | "baseline-reused"
        | "baseline-records-differ"
        | "baseline-unverified";
    }
  | { readonly kind: "support"; readonly checks: readonly SupportingCheck[] };

export function assessUnrelatedFailure(
  failure: Failure,
  snapshots: CheckSnapshots,
): UnrelatedAssessment | undefined {
  const { failureEvidence, failureSha256, name, revision, runId } = failure;
  if (failureEvidence?.kind !== "unrelated") {
    return undefined;
  }

  const recordedPlan = snapshots.recordedPlan.find(
    (check) => check.name === name,
  );
  const currentPlan = snapshots.currentPlan?.find(
    (check) => check.name === name,
  );
  const relevantHeadChecks = currentPlan?.relevantHeadChecks;
  if (
    !relevantHeadChecks?.length ||
    !recordedPlan ||
    !currentPlan ||
    !hasEquivalentObligation(recordedPlan, currentPlan) ||
    relevantHeadChecks.includes(name)
  ) {
    return undefined;
  }
  if (failureEvidence.baselineRunId === runId) {
    return { kind: "baseline-reused" };
  }
  if (revision !== snapshots.comparison.head || failureSha256 === undefined) {
    return { kind: "baseline-unverified" };
  }

  const baseline = findVerifiedRun({
    snapshots,
    name,
    side: "base",
    runId: failureEvidence.baselineRunId,
  });
  if (baseline.kind === "records-differ") {
    return { kind: "baseline-records-differ" };
  }
  if (
    baseline.kind !== "verified" ||
    baseline.observation.outcome !== "failed" ||
    baseline.observation.failureSha256 !== failureSha256
  ) {
    return { kind: "baseline-unverified" };
  }

  const runIds = new Set([runId, baseline.observation.runId]);
  return {
    kind: "support",
    checks: relevantHeadChecks.map((checkName) =>
      assessSupportingCheck({ snapshots, name: checkName, runIds }),
    ),
  };
}

interface AssessSupportingCheckInput {
  readonly snapshots: CheckSnapshots;
  readonly name: string;
  readonly runIds: ReadonlySet<string>;
}

function assessSupportingCheck({
  snapshots,
  name,
  runIds,
}: AssessSupportingCheckInput): SupportingCheck {
  const before = snapshots.recordedPlan.find((check) => check.name === name);
  const now = snapshots.currentPlan?.find((check) => check.name === name);
  if (!before || !now || !hasEquivalentObligation(before, now)) {
    return { name, status: "plan" };
  }

  const result = findVerifiedRun({ snapshots, name, side: "head" });
  if (result.kind === "run-replaced") {
    return {
      name,
      status: "run-replaced",
      replacement: assessHeadPass({
        snapshots,
        observation: result.observation,
        runIds,
      }),
    };
  }
  if (result.kind === "records-differ") {
    return { name, status: "records-differ" };
  }
  if (result.kind !== "verified") {
    return { name, status: "pass-needed" };
  }

  const status = assessHeadPass({
    snapshots,
    observation: result.observation,
    runIds,
  });
  return {
    name,
    status:
      status === "verified" || status === "reused" ? status : "pass-needed",
  };
}

interface AssessHeadPassInput {
  readonly snapshots: CheckSnapshots;
  readonly observation: CheckObservation;
  readonly runIds: ReadonlySet<string>;
}

function assessHeadPass({
  snapshots,
  observation,
  runIds,
}: AssessHeadPassInput): HeadPassStatus {
  if (!hasLinkedRun(observation, snapshots)) {
    return "unlinked";
  }

  const outcome = observedOutcome(observation);
  if (outcome !== "passed") {
    return outcome;
  }
  if (observation.revision !== snapshots.comparison.head) {
    return "missing-revision";
  }

  return runIds.has(observation.runId) ? "reused" : "verified";
}

interface VerifiedRunInput {
  readonly snapshots: CheckSnapshots;
  readonly name: string;
  readonly side: "base" | "head";
  readonly runId?: string;
}

type VerifiedRun =
  | { readonly kind: "unverified" | "records-differ" }
  | {
      readonly kind: "verified" | "run-replaced";
      readonly observation: CheckObservation;
    };

function findVerifiedRun(input: VerifiedRunInput): VerifiedRun {
  const { snapshots, name, side, runId } = input;
  const { recordedChecks, currentChecks } = snapshots;
  const invalid = (observations: Observations | undefined) =>
    side === "base"
      ? observations?.invalidBaseNames?.includes(name)
      : observations?.invalidNames.includes(name);
  if (invalid(recordedChecks) || invalid(currentChecks)) {
    return { kind: "unverified" };
  }

  const matches = (entry: CheckObservation) =>
    entry.name === name &&
    isHeadRun(entry) === (side === "head") &&
    (runId === undefined || entry.runId === runId);
  const recorded = recordedChecks.entries.filter(matches);
  const current = currentChecks?.entries.filter(matches);
  const record = recorded.at(0);
  const currentRecord = current?.at(0);
  if (
    recorded.length !== 1 ||
    current?.length !== 1 ||
    !record ||
    !currentRecord
  ) {
    return { kind: "unverified" };
  }

  if (currentRecord.runId !== record.runId) {
    return { kind: "run-replaced", observation: currentRecord };
  }
  if (record.source === "claimed" || !hasLinkedRun(record, snapshots)) {
    return { kind: "unverified" };
  }
  if (!isDeepStrictEqual(record, currentRecord)) {
    return { kind: "records-differ" };
  }

  return { kind: "verified", observation: record };
}

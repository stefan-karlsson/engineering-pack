import { isDeepStrictEqual } from "node:util";
import type {
  CheckObservation,
  Observations,
  ReviewCheck,
} from "./assessCheck.ts";
import { hasEquivalentObligation } from "./checkEvidence.ts";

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

export function hasVerifiedUnrelatedFailure(
  failure: Failure,
  snapshots: CheckSnapshots,
): boolean {
  const { failureEvidence, failureSha256, name, revision, runId } = failure;
  if (
    failureEvidence?.kind !== "unrelated" ||
    failureEvidence.baselineRunId === runId ||
    revision !== snapshots.comparison.head ||
    failureSha256 === undefined
  ) {
    return false;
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
    return false;
  }

  const baseline = findVerifiedRun({
    snapshots,
    name,
    side: "base",
    runId: failureEvidence.baselineRunId,
  });
  return (
    baseline?.outcome === "failed" &&
    baseline.failureSha256 === failureSha256 &&
    relevantHeadChecks.every((checkName) => {
      const wasPlanned = snapshots.recordedPlan.find(
        (check) => check.name === checkName,
      );
      const isPlanned = snapshots.currentPlan?.find(
        (check) => check.name === checkName,
      );
      const result = findVerifiedRun({
        snapshots,
        name: checkName,
        side: "head",
      });
      return (
        wasPlanned &&
        isPlanned &&
        hasEquivalentObligation(wasPlanned, isPlanned) &&
        result?.outcome === "passed" &&
        result.revision === snapshots.comparison.head &&
        result.runId !== runId &&
        result.runId !== baseline.runId
      );
    })
  );
}

interface VerifiedRunInput {
  readonly snapshots: CheckSnapshots;
  readonly name: string;
  readonly side: "base" | "head";
  readonly runId?: string;
}

function findVerifiedRun(
  input: VerifiedRunInput,
): CheckObservation | undefined {
  const { snapshots, name, side, runId } = input;
  const { recordedChecks, currentChecks } = snapshots;
  const invalid = (observations: Observations | undefined) =>
    side === "base"
      ? observations?.invalidBaseNames?.includes(name)
      : observations?.invalidNames.includes(name);
  if (invalid(recordedChecks) || invalid(currentChecks)) {
    return undefined;
  }

  const matches = (entry: CheckObservation) =>
    entry.name === name &&
    isHeadRun(entry) === (side === "head") &&
    (runId === undefined || entry.runId === runId);
  const recorded = recordedChecks.entries.filter(matches);
  const current = currentChecks?.entries.filter(matches);
  const record = recorded.at(0);
  if (
    recorded.length !== 1 ||
    current?.length !== 1 ||
    !record ||
    record.source === "claimed" ||
    !hasLinkedRun(record, snapshots) ||
    !isDeepStrictEqual(record, current.at(0))
  ) {
    return undefined;
  }

  return record;
}

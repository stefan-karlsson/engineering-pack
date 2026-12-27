import {
  type AssessedCheck,
  assessCheck,
  type Observations,
  type ReviewCheck,
} from "./assessCheck.ts";

export type {
  CheckObservation,
  Observations,
  ReviewCheck,
} from "./assessCheck.ts";

export interface ReviewBasis {
  readonly requirements: readonly string[];
  readonly requirementsSourceSha256?: string;
  readonly repositorySourcesSha256?: string;
  readonly supportingSelectionSha256?: string;
  readonly policySha256: string;
  readonly packVersion: string;
  readonly packDigest: string;
  readonly settingsSha256: string;
}

export interface Finding {
  readonly kind: "blocker" | "suggestion";
  readonly location: string;
  readonly impact: string;
  readonly nextStep: string;
}

interface AssessEvidenceInput {
  readonly comparison: Applicability;
  readonly recordedBasis: ReviewBasis;
  readonly currentBasis: ReviewBasis | undefined;
  readonly currentConflict?: string | undefined;
  readonly inputSha256: string;
  readonly recordedPlan: readonly ReviewCheck[];
  readonly currentPlan: readonly ReviewCheck[] | undefined;
  readonly recordedChecks: Observations;
  readonly currentChecks: Observations | undefined;
  readonly findings: readonly Finding[];
  readonly isReviewComplete: boolean;
  readonly hasSupportingGaps?: boolean;
}

type ChangedInput =
  | "comparison"
  | "requirements"
  | "policy"
  | "supporting evidence"
  | "pack"
  | "settings";
export type Applicability = "current" | "stale" | "unverified";
type Verdict = "Changes requested" | "Inconclusive" | "No blocking findings";

export interface EvidenceAssessment {
  readonly applicability: Applicability;
  readonly changedInputs: readonly ChangedInput[];
  readonly checkCoverage: "complete" | "incomplete";
  readonly checks: readonly AssessedCheck[];
  readonly currentFindings: readonly Finding[];
  readonly historicalFindings: readonly Finding[];
  readonly verdict: Verdict;
  readonly nextSteps: readonly string[];
}

export function assessEvidence(input: AssessEvidenceInput): EvidenceAssessment {
  const {
    comparison,
    recordedBasis,
    currentBasis,
    currentConflict,
    findings,
    isReviewComplete,
  } = input;
  const changedInputs = findChanges(comparison, recordedBasis, currentBasis);
  const isContextCurrent =
    comparison === "current" &&
    currentBasis !== undefined &&
    currentConflict === undefined;
  const applicability =
    changedInputs.length > 0
      ? "stale"
      : isContextCurrent
        ? "current"
        : "unverified";
  const checks = assessChecks(input, applicability);
  const currentFindings = applicability === "current" ? findings : [];
  const historicalFindings = applicability === "current" ? [] : findings;
  const hasBlocker =
    currentFindings.some(({ kind }) => kind === "blocker") ||
    checks.some(({ hasConfirmedFailure }) => hasConfirmedFailure);
  const checkCoverage = hasCompleteChecks(input, checks)
    ? "complete"
    : "incomplete";
  const isIncomplete =
    applicability !== "current" ||
    !isReviewComplete ||
    input.hasSupportingGaps === true ||
    checkCoverage === "incomplete";

  return {
    applicability,
    changedInputs,
    checkCoverage,
    checks,
    currentFindings,
    historicalFindings,
    verdict: getVerdict(hasBlocker, isIncomplete),
    nextSteps: [
      ...(currentConflict ? [currentConflict] : []),
      ...changedInputs
        .filter((part) => part !== "policy" || currentConflict === undefined)
        .map((part) => `Review again with the current ${part}.`),
      ...getRecoverySteps(input, checks),
    ],
  };
}

function findChanges(
  comparison: Applicability,
  recorded: ReviewBasis,
  current: ReviewBasis | undefined,
): readonly ChangedInput[] {
  const changes: ChangedInput[] = comparison === "stale" ? ["comparison"] : [];
  if (!current) {
    return changes;
  }
  if (
    recorded.requirementsSourceSha256 !== current.requirementsSourceSha256 ||
    recorded.requirements.length !== current.requirements.length ||
    recorded.requirements.some(
      (requirement, index) => requirement !== current.requirements.at(index),
    )
  ) {
    changes.push("requirements");
  }
  if (
    recorded.policySha256 !== current.policySha256 ||
    recorded.repositorySourcesSha256 !== current.repositorySourcesSha256
  ) {
    changes.push("policy");
  }
  if (
    recorded.supportingSelectionSha256 !== current.supportingSelectionSha256
  ) {
    changes.push("supporting evidence");
  }
  if (
    recorded.packVersion !== current.packVersion ||
    recorded.packDigest !== current.packDigest
  ) {
    changes.push("pack");
  }
  if (recorded.settingsSha256 !== current.settingsSha256) {
    changes.push("settings");
  }

  return changes;
}

function assessChecks(
  input: AssessEvidenceInput,
  applicability: Applicability,
) {
  const { recordedPlan, currentPlan, recordedChecks, currentChecks } = input;
  const names = new Set([
    ...recordedPlan.map(({ name }) => name),
    ...(currentPlan?.map(({ name }) => name) ?? []),
    ...listObservedNames(recordedChecks),
    ...listObservedNames(currentChecks),
  ]);

  return [...names].toSorted().map((name) =>
    assessCheck({
      name,
      applicability,
      inputSha256: input.inputSha256,
      recordedCheck: recordedPlan.find((check) => check.name === name),
      currentCheck: currentPlan?.find((check) => check.name === name),
      hasCurrentPlan: currentPlan !== undefined,
      recordedChecks,
      currentChecks,
    }),
  );
}

function listObservedNames(observations: Observations | undefined) {
  return observations
    ? [
        ...observations.entries.map(({ name }) => name),
        ...observations.invalidNames,
      ]
    : [];
}

function hasCompleteChecks(
  input: AssessEvidenceInput,
  checks: readonly AssessedCheck[],
) {
  return (
    input.currentPlan !== undefined &&
    input.currentChecks?.hasInvalidEntries === false &&
    !input.recordedChecks.hasInvalidEntries &&
    checks.every(
      ({ planChange, status }) =>
        planChange === "unchanged" &&
        (status === "passed" || status === "failed" || status === "skipped"),
    )
  );
}

function getRecoverySteps(
  input: AssessEvidenceInput,
  checks: readonly AssessedCheck[],
) {
  const {
    comparison,
    currentBasis,
    currentPlan,
    currentChecks,
    recordedChecks,
    isReviewComplete,
  } = input;

  return [
    ...(comparison === "unverified"
      ? [
          "Restore access to the trusted repository and recheck the selected range.",
        ]
      : []),
    ...(currentBasis
      ? []
      : ["Restore access to the trusted review context and recheck."]),
    ...(currentPlan
      ? []
      : ["Obtain and validate the current authoritative check plan."]),
    ...(checks.some(
      ({ planChange }) =>
        planChange !== "unchanged" && planChange !== "unverified",
    )
      ? [
          "Reconcile the affected checks with the authoritative plan and record the review again.",
        ]
      : []),
    ...(currentChecks &&
    !currentChecks.hasInvalidEntries &&
    !recordedChecks.hasInvalidEntries
      ? []
      : [
          "Ask the verifier for well-formed observations bound to this review.",
        ]),
    ...(isReviewComplete ? [] : ["Complete the missing review coverage."]),
    ...(input.hasSupportingGaps
      ? [
          "Obtain the missing supporting evidence named in coverage before settling the affected behaviour.",
        ]
      : []),
  ];
}

function getVerdict(hasBlocker: boolean, isIncomplete: boolean): Verdict {
  if (hasBlocker) {
    return "Changes requested";
  }

  return isIncomplete ? "Inconclusive" : "No blocking findings";
}

import {
  type AssessedCheck,
  assessCheck,
  type FailureExplanation,
  hasWellFormedHeadObservations,
  type Observations,
  type ReviewCheck,
} from "./assessCheck.ts";
import {
  bindFindings,
  type FindingBasis,
  type UnresolvedFinding,
} from "./bindFindings.ts";
import {
  type Fault,
  type Finding,
  isBlockingFinding,
  needsEvidenceForVerdict,
} from "./Finding.ts";

import {
  assessResponsibilityCoverage,
  type ResponsibilityCoverage,
} from "./responsibilityCoverage.ts";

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
  readonly findingBasis: FindingBasis;
  readonly isReviewComplete: boolean;
  readonly hasSupportingGaps?: boolean;
  readonly responsibilityCoverage?: ResponsibilityCoverage | undefined;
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
  readonly invalidBaseObservations: {
    readonly recorded: readonly string[];
    readonly current: readonly string[];
  };
  readonly findingSource: "scripted judgment";
  readonly responsibilityCoverage?:
    | ReturnType<typeof assessResponsibilityCoverage>
    | undefined;
  readonly currentFindings: readonly Finding[];
  readonly historicalFindings: readonly Finding[];
  readonly unresolvedFindings: readonly UnresolvedFinding[];
  readonly verdict: Verdict;
  readonly nextSteps: readonly string[];
}

export function assessEvidence(input: AssessEvidenceInput): EvidenceAssessment {
  return assessEvidenceForReport(input).evidence;
}

export interface AssessedReport {
  readonly evidence: EvidenceAssessment;
  readonly explanations: ReadonlyMap<string, FailureExplanation>;
  readonly recordedChecks: Observations;
  readonly currentChecks: Observations | undefined;
  readonly hasCurrentPlan: boolean;
  readonly hasCurrentConflict: boolean;
  readonly isReviewComplete: boolean;
  readonly hasSupportingGaps: boolean;
}

export function assessEvidenceForReport(
  input: AssessEvidenceInput,
): AssessedReport {
  const {
    comparison,
    recordedBasis,
    currentBasis,
    currentConflict,
    findings: proposals,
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
  const { findings, unresolvedFindings } = bindFindings(
    proposals,
    input.findingBasis,
  );
  const responsibilityCoverage =
    input.responsibilityCoverage &&
    assessResponsibilityCoverage(
      input.responsibilityCoverage,
      input.findingBasis,
    );
  const isReviewComplete =
    input.isReviewComplete && responsibilityCoverage?.isComplete !== false;
  const currentFindings = applicability === "current" ? findings : [];
  const historicalFindings = applicability === "current" ? [] : findings;
  const currentFaults = currentFindings.filter(
    (finding): finding is Fault =>
      finding.kind === "defect" || finding.kind === "omission",
  );
  const assessments = assessChecks(input, applicability, currentFaults);
  const checks = assessments.map(({ check }) => check);
  const hasBlocker =
    currentFindings.some(isBlockingFinding) ||
    checks.some(({ hasConfirmedFailure }) => hasConfirmedFailure);
  const checkCoverage = hasCompleteChecks(input, checks)
    ? "complete"
    : "incomplete";
  const unresolved = currentFindings.filter(needsEvidenceForVerdict);
  const isIncomplete =
    applicability !== "current" ||
    !isReviewComplete ||
    unresolved.length > 0 ||
    unresolvedFindings.length > 0 ||
    input.hasSupportingGaps === true ||
    checkCoverage === "incomplete";

  const evidence: EvidenceAssessment = {
    applicability,
    changedInputs,
    checkCoverage,
    checks,
    invalidBaseObservations: {
      recorded: input.recordedChecks.invalidBaseNames ?? [],
      current: input.currentChecks?.invalidBaseNames ?? [],
    },
    findingSource: "scripted judgment",
    ...(responsibilityCoverage === undefined ? {} : { responsibilityCoverage }),
    currentFindings,
    historicalFindings,
    unresolvedFindings,
    verdict: getVerdict(hasBlocker, isIncomplete),
    nextSteps: [
      ...(currentConflict ? [currentConflict] : []),
      ...changedInputs
        .filter((part) => part !== "policy" || currentConflict === undefined)
        .map((part) => `Review again with the current ${part}.`),
      ...getRecoverySteps(input, checks),
      ...(applicability === "current" &&
      responsibilityCoverage?.isComplete === false
        ? [
            "Resolve the missing responsibility or interaction coverage listed in the review.",
          ]
        : []),
      ...unresolved.map(({ nextStep }) => nextStep),
      ...(applicability === "current" && unresolvedFindings.length > 0
        ? [
            "Resolve the finding references against the approved review input before settling those claims.",
          ]
        : []),
    ],
  };
  const explanations = new Map<string, FailureExplanation>();
  for (const { check, explanation } of assessments) {
    if (explanation) {
      explanations.set(check.name, explanation);
    }
  }

  return {
    evidence,
    explanations,
    recordedChecks: input.recordedChecks,
    currentChecks: input.currentChecks,
    hasCurrentPlan: input.currentPlan !== undefined,
    hasCurrentConflict: currentConflict !== undefined,
    isReviewComplete,
    hasSupportingGaps: input.hasSupportingGaps === true,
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
  currentFaults: readonly Fault[],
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
      comparison: input.findingBasis.comparison,
      recordedPlan,
      currentPlan,
      inputSha256: input.inputSha256,
      recordedCheck: recordedPlan.find((check) => check.name === name),
      currentCheck: currentPlan?.find((check) => check.name === name),
      hasCurrentPlan: currentPlan !== undefined,
      recordedChecks,
      currentChecks,
      currentFaults,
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
    hasWellFormedHeadObservations(input.currentChecks) &&
    hasWellFormedHeadObservations(input.recordedChecks) &&
    checks.every(
      ({ planChange, isSettled }) => planChange === "unchanged" && isSettled,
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
    ...(hasWellFormedHeadObservations(currentChecks) &&
    hasWellFormedHeadObservations(recordedChecks)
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

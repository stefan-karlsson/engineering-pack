import {
  type AssessedCheck,
  type FailureExplanation,
  getCheckNextStep,
  isObservationProblem,
  type ReviewCheck,
} from "./assessCheck.ts";
import type { AssessedReport } from "./assessEvidence.ts";
import { observedOutcome } from "./checkEvidence.ts";
import { isHeadRun, type SupportingCheck } from "./explainFailure.ts";
import { isBlockingFinding, needsEvidenceForVerdict } from "./Finding.ts";
import { observationSourceStatus, presentRuns } from "./presentRuns.ts";

const scope =
  "Offline evidence for the selected comparison. The report runs no project checks. Scripted findings are separate.";

const statusText = {
  passed: "Passed.",
  failed: "Failed.",
  missing: "Usable result missing.",
  skipped: "Skipped for ordinary coverage.",
  interrupted: "Run interrupted.",
  incomplete: "Run incomplete.",
  claimed: "Claim only.",
  stale: "Recorded result stale.",
  invalid: "Malformed observations.",
  duplicate: "Duplicate observations.",
  conflicting: "Conflicting observations.",
} satisfies Record<AssessedCheck["status"], string>;

export function presentChecks(report?: AssessedReport): readonly string[] {
  if (!report) {
    return [scope, "Check results withheld. Follow the withholding reason."];
  }

  const { evidence, recordedChecks, currentChecks } = report;
  const isCurrent = evidence.applicability === "current";
  const names = evidence.checks.map(({ name }) => name);
  const knownNames = new Set(names);
  const detachedNames = [
    ...new Set(
      evidence.checks.flatMap(({ recordedObligation, currentObligation }) => [
        ...(recordedObligation?.relevantHeadChecks ?? []),
        ...(currentObligation?.relevantHeadChecks ?? []),
      ]),
    ),
  ]
    .filter((name) => !knownNames.has(name))
    .toSorted();
  const references = new Map(
    [...names, ...detachedNames].map((name, index) => [name, `#${index + 1}`]),
  );
  const reference = (name: string) => references.get(name) ?? "unlisted check";
  const hasCurrentSource = !observationSourceStatus(currentChecks);
  const hasMissingSource =
    observationSourceStatus(recordedChecks) || !hasCurrentSource;
  const requiredBy = new Map<string, string[]>();
  const replacementSupport = new Set<string>();
  if (isCurrent) {
    for (const [name, explanation] of report.explanations) {
      if (
        explanation.kind === "unrelated" &&
        explanation.assessment.kind === "support"
      ) {
        for (const support of explanation.assessment.checks) {
          if (support.status === "run-replaced") {
            replacementSupport.add(support.name);
          }
          if (support.status !== "verified") {
            continue;
          }
          requiredBy.set(support.name, [
            ...(requiredBy.get(support.name) ?? []),
            reference(name),
          ]);
        }
      }
    }
  }

  return [
    scope,
    describeVerdict(report),
    ...(isCurrent ? reviewActions(report) : []),
    ...(evidence.checks.some(
      ({ recordedObligation, currentObligation }) =>
        recordedObligation || currentObligation,
    )
      ? []
      : ["No planned checks in the available evidence."]),
    ...evidence.checks.map((check) => {
      const ref = reference(check.name);
      const label = `Check ${ref} ${quoteLabel(check.name)} (${describePlan(check, reference)}).`;
      const runs = presentRuns(check, recordedChecks, currentChecks);
      if (!isCurrent) {
        return `${label} ${runs}`;
      }

      const gates = requiredBy.get(check.name);
      const explanation = report.explanations.get(check.name);
      const effect =
        check.planChange === "unplanned" || check.planChange === "removed"
          ? {}
          : describeEffect(check, explanation, reference);
      const status =
        check.planChange === "unplanned"
          ? "Observation only. No check credit. Outside-plan evidence leaves coverage incomplete."
          : statusText[check.status];
      const action =
        report.hasCurrentPlan &&
        (!hasMissingSource || check.hasConfirmedFailure || hasPlanChange(check))
          ? checkAction({
              check,
              ref,
              hasCurrentSource,
              defersToException: replacementSupport.has(check.name),
              offersAlternative: effect.offersAlternative,
            })
          : undefined;

      return [
        label,
        status,
        runs,
        effect.text,
        gates ? `Verified head support for ${gates.join(", ")}.` : undefined,
        action,
      ]
        .filter(Boolean)
        .join(" ");
    }),
    ...detachedNames.map(
      (name) =>
        `Check ${reference(name)} ${quoteLabel(name)} (named as support, no approved check or observation).`,
    ),
  ];
}

function describeVerdict({
  evidence,
  hasCurrentConflict,
}: AssessedReport): string {
  const { applicability, changedInputs, checkCoverage, verdict } = evidence;
  if (applicability === "current") {
    return `${verdict}. Check coverage ${checkCoverage}.`;
  }
  if (hasCurrentConflict) {
    return "Verdict withheld. Resolve the conflict in the approved sources and review again. Recorded and current snapshots follow for reference.";
  }
  if (changedInputs.length > 0) {
    return `Verdict withheld. Review again with current ${changedInputs.join(", ")}. Recorded and current snapshots follow for reference.`;
  }

  return "Verdict withheld. Restore access to the trusted comparison and review context, then verify again. Recorded and current snapshots follow for reference.";
}

function reviewActions(report: AssessedReport): readonly string[] {
  const { evidence, recordedChecks, currentChecks } = report;
  const sourceActions = [
    { label: "recorded", snapshot: recordedChecks },
    { label: "current", snapshot: currentChecks },
  ].flatMap(({ label, snapshot }) => {
    const status = observationSourceStatus(snapshot);
    if (status) {
      return [
        `The ${label} observation source is ${status}. Ask the verifier for a valid snapshot.`,
      ];
    }
    if (snapshot?.hasUnidentifiedEntries) {
      return [
        `The ${label} source contains unidentified records. Ask the verifier to reconcile them.`,
      ];
    }

    return [];
  });

  return [
    ...sourceActions,
    ...(report.hasCurrentPlan
      ? []
      : ["Restore the current approved check plan."]),
    ...(report.isReviewComplete
      ? []
      : ["Complete the missing review coverage."]),
    ...(report.hasSupportingGaps
      ? ["Obtain the supporting evidence listed in coverage."]
      : []),
    ...(evidence.currentFindings.some(isBlockingFinding)
      ? ["Address the current blocking findings in the report."]
      : []),
    ...(evidence.unresolvedFindings.length
      ? ["Resolve the finding references listed in the evidence."]
      : []),
    ...(evidence.currentFindings.some(needsEvidenceForVerdict)
      ? ["Resolve the required questions or concerns in the findings."]
      : []),
    ...(evidence.invalidBaseObservations.recorded.length ||
    evidence.invalidBaseObservations.current.length
      ? ["The evidence lists malformed base records."]
      : []),
  ];
}

function describePlan(
  check: AssessedCheck,
  reference: (name: string) => string,
): string {
  const { planChange, recordedObligation, currentObligation } = check;
  switch (planChange) {
    case "added":
      return `added, ${obligationLabel(currentObligation)}`;
    case "removed":
      return `removed, was ${obligationLabel(recordedObligation)}`;
    case "unverified":
      return `current plan unavailable, recorded ${obligationLabel(recordedObligation)}`;
    case "obligation-changed":
      return describeObligationChange(
        recordedObligation,
        currentObligation,
        reference,
      );
    case "unchanged":
    case "unplanned":
      return obligationLabel(currentObligation);
    default:
      return planChange satisfies never;
  }
}

function obligationLabel(obligation: ReviewCheck | undefined): string {
  if (!obligation) {
    return "unplanned";
  }

  return obligation.mustPass
    ? "required, must pass"
    : obligation.isRequired
      ? "required"
      : "optional";
}

function describeObligationChange(
  before: ReviewCheck | undefined,
  now: ReviewCheck | undefined,
  reference: (name: string) => string,
): string {
  const priorDuty = obligationLabel(before);
  const currentDuty = obligationLabel(now);
  const hadException = Boolean(before?.allowsUnrelatedFailure);
  const hasException = Boolean(now?.allowsUnrelatedFailure);
  const priorSupport = before?.relevantHeadChecks?.map(reference).join(", ");
  const currentSupport = now?.relevantHeadChecks?.map(reference).join(", ");

  return [
    priorDuty === currentDuty
      ? currentDuty
      : `was ${priorDuty}, now ${currentDuty}`,
    hadException === hasException
      ? ""
      : `unrelated failure exception ${hasException ? "added" : "removed"}`,
    priorSupport === currentSupport
      ? ""
      : `head support was ${priorSupport ?? "none"}, now ${currentSupport ?? "none"}`,
  ]
    .filter(Boolean)
    .join(", ");
}

interface CheckActionInput {
  readonly check: AssessedCheck;
  readonly ref: string;
  readonly hasCurrentSource: boolean;
  readonly defersToException: boolean;
  readonly offersAlternative: boolean | undefined;
}

function checkAction({
  check,
  ref,
  hasCurrentSource,
  defersToException,
  offersAlternative,
}: CheckActionInput) {
  const { status, current, isSettled, hasConfirmedFailure } = check;
  const name = `check ${ref}`;
  if (hasPlanChange(check)) {
    return planRecovery(check, name, hasCurrentSource);
  }
  if (
    (status === "duplicate" || status === "conflicting") &&
    isSettled &&
    check.isRequired === false
  ) {
    return "This optional issue does not block ordinary check coverage.";
  }
  if (!hasConfirmedFailure) {
    if (defersToException && (status === "stale" || status === "missing")) {
      return undefined;
    }
    const reconcileFailure = retainedFailureRecovery(check, name);
    if (reconcileFailure) {
      return reconcileFailure;
    }
    if (status === "stale" && current) {
      return replacementRecovery(observedOutcome(current), name);
    }
  }

  return offersAlternative ? undefined : getCheckNextStep({ ...check, name });
}

function hasPlanChange(check: AssessedCheck): boolean {
  return check.planChange !== "unchanged" && check.planChange !== "unverified";
}

function planRecovery(
  check: AssessedCheck,
  name: string,
  hasCurrentSource: boolean,
): string {
  const reconcile = `Reconcile ${name} with the current check plan`;
  const recordAgain = "Then record the review again.";
  if (check.planChange === "removed") {
    return `${reconcile}. If removal is confirmed, keep any observations for ${name} as history and leave them out of the fresh review evidence.`;
  }
  if (check.hasConfirmedFailure) {
    return `${getCheckNextStep({ ...check, name })} ${reconcile} and record the review again.`;
  }
  if (isObservationProblem(check.status)) {
    const fix = `ask the verifier to reconcile the ${check.status} observations for ${name} into one valid result`;
    const observationRecovery = !check.currentObligation
      ? `If the check stays in the plan, ${fix}.`
      : check.isRequired === false && check.status !== "invalid"
        ? `If the optional observations still block coverage, ${fix}.`
        : getCheckNextStep({ ...check, name });

    return `${reconcile}. ${observationRecovery} ${recordAgain}`;
  }

  const reconcileFailure = retainedFailureRecovery(check, name);
  if (reconcileFailure) {
    return `${reconcile}. ${reconcileFailure}`;
  }

  const outcome = check.current && observedOutcome(check.current);
  if (
    check.isRequired &&
    ((!outcome && hasCurrentSource) ||
      (outcome === "failed" && check.currentObligation?.mustPass))
  ) {
    return `${reconcile}. Obtain a verified, bound pass for ${name} and record the review again.`;
  }
  if (
    outcome &&
    outcome !== "passed" &&
    (outcome === "failed"
      ? check.currentObligation !== undefined && !check.isSettled
      : check.isRequired)
  ) {
    return `${reconcile}. ${replacementRecovery(outcome, name)}`;
  }

  return `${reconcile} and record the review again.`;
}

function retainedFailureRecovery(
  check: AssessedCheck,
  name: string,
): string | undefined {
  if (
    check.isRequired !== false ||
    check.isSettled ||
    isObservationProblem(check.status)
  ) {
    return undefined;
  }

  const hasUnverifiedFailure = check.currentRuns.some(
    ({ observation, isLinked }) =>
      isHeadRun(observation) &&
      observation.outcome === "failed" &&
      (!isLinked || observation.source === "claimed"),
  );

  return hasUnverifiedFailure
    ? `Ask the verifier to reconcile the unverified failure record for ${name} before recording the review again.`
    : undefined;
}

function replacementRecovery(
  outcome: ReturnType<typeof observedOutcome>,
  name: string,
): string {
  switch (outcome) {
    case "passed":
      return `Record the review again with the current result for ${name}.`;
    case "claimed":
      return `Replace the claim with a verified, bound pass for ${name} and record the review again.`;
    case "interrupted":
    case "incomplete":
      return `Complete ${name} and record a verified, bound pass in a fresh review.`;
    case "failed":
      return `Obtain a linked explanation for the failure in ${name} or verify a subsequent pass, then record the review again.`;
    default:
      return outcome satisfies never;
  }
}

interface Effect {
  readonly text?: string;
  readonly offersAlternative?: boolean;
}

function describeEffect(
  check: AssessedCheck,
  explanation: FailureExplanation | undefined,
  reference: (name: string) => string,
): Effect {
  const { status, hasConfirmedFailure, isSettled, planChange } = check;
  if (explanation?.kind === "unrelated") {
    return describeUnrelated(check, explanation, reference);
  }
  if (hasConfirmedFailure) {
    return {
      text:
        explanation?.kind === "finding"
          ? "A linked finding explains the failure. The failed gate still requests changes."
          : "Current failure requests changes.",
    };
  }
  if (status === "passed" && planChange === "unchanged") {
    return { text: "Counts toward coverage." };
  }
  if (status === "failed" && isSettled && explanation?.kind === "finding") {
    return {
      text: "A linked finding explains the failure and settles coverage.",
    };
  }

  return {};
}

function describeUnrelated(
  check: AssessedCheck,
  explanation: Extract<FailureExplanation, { kind: "unrelated" }>,
  reference: (name: string) => string,
): Effect {
  const { assessment, isAuthorized } = explanation;
  const blocking = check.hasConfirmedFailure
    ? "Current failure requests changes. "
    : "";
  if (assessment.kind !== "support") {
    const reasons = {
      "baseline-reused": "The proposed base run reuses the head run ID.",
      "baseline-records-differ":
        "The recorded and current base failure records differ.",
      "baseline-unverified": "A matching verified base failure is missing.",
    };

    return { text: blocking + reasons[assessment.kind] };
  }

  const support = Map.groupBy(assessment.checks, ({ status }) => status);
  const refs = (status: (typeof assessment.checks)[number]["status"]) =>
    support
      .get(status)
      ?.map(({ name }) => reference(name))
      .join(", ");
  const passes = refs("verified");
  if (
    passes &&
    support.size === 1 &&
    check.status === "failed" &&
    check.isSettled
  ) {
    const what = isAuthorized
      ? "Approved exception"
      : "Optional failure settled";
    return {
      text: `${what} with a matching base failure and verified head passes from ${passes}.`,
    };
  }

  const ineligible = refs("plan");
  const missing = refs("pass-needed");
  const reused = refs("reused");
  const different = refs("records-differ");
  const replacements = assessment.checks.filter(
    (check): check is SupportReplacement => check.status === "run-replaced",
  );
  const issues = [
    passes
      ? `Matching base failure. Verified head support from ${passes}.`
      : "Matching base failure.",
    ineligible
      ? `Reconcile plan eligibility for ${ineligible} before reassessing the exception.`
      : "",
    reused
      ? `The head run for ${reused} reuses a gate run ID. Verify a separate passing head run.`
      : "",
    different
      ? `Head records differ for ${different}. Reconcile them before counting that support.`
      : "",
    ...describeSupportReplacements(replacements, reference),
  ].filter(Boolean);
  const ready = replacements.filter(
    ({ replacement }) => replacement === "verified",
  );
  const readyRefs = ready.map(({ name }) => reference(name)).join(", ");
  const recordReplacements = `record the verified replacement head ${ready.length === 1 ? "pass" : "passes"} from ${readyRefs} in a fresh review`;
  const hasOtherSupportIssue =
    Boolean(ineligible || reused || different) ||
    ready.length !== replacements.length;
  if (isAuthorized && check.hasConfirmedFailure && !hasOtherSupportIssue) {
    if (readyRefs) {
      const finish = missing
        ? `obtain verified head passes from ${missing} and ${recordReplacements}`
        : recordReplacements;

      return {
        text: `${blocking}${issues.join(" ")} Fix the failure or ${finish} for the approved exception.`,
        offersAlternative: true,
      };
    }
    if (missing) {
      return {
        text: `${blocking}${issues.join(" ")} Fix the failure or verify the approved exception with verified head passes from ${missing}.`,
        offersAlternative: true,
      };
    }
  }
  if (readyRefs) {
    issues.push(
      ineligible
        ? `Verified replacement head evidence from ${readyRefs} is available pending plan reconciliation.`
        : `For the exception, ${recordReplacements}.`,
    );
  }
  if (missing) {
    issues.push(
      ineligible
        ? `Eligible checks ${missing} still lack verified head passes.`
        : `Obtain verified head passes from ${missing}.`,
    );
  }

  return { text: blocking + issues.join(" ") };
}

type SupportReplacement = Extract<SupportingCheck, { status: "run-replaced" }>;

function describeSupportReplacements(
  checks: readonly SupportReplacement[],
  reference: (name: string) => string,
): readonly string[] {
  const reason = {
    claimed: "The replacement is only a claim.",
    failed: "The replacement failed.",
    interrupted: "The replacement was interrupted.",
    incomplete: "The replacement is incomplete.",
    unlinked: "The replacement is unlinked.",
    "missing-revision":
      "The replacement is missing the selected head revision.",
    reused: "The replacement reuses the gate or baseline run ID.",
  } satisfies Record<
    Exclude<SupportReplacement["replacement"], "verified">,
    string
  >;
  const groups = Map.groupBy(checks, ({ replacement }) => replacement);
  return [...groups].map(([status, group]) => {
    const names = group.map(({ name }) => reference(name)).join(", ");
    const change = `The head run changed for ${names}.`;
    if (status === "verified") {
      return change;
    }

    return `${change} ${reason[status]} Obtain a verified pass bound to the selected head with a run ID distinct from the gate and baseline, then record the review again.`;
  });
}

function quoteLabel(name: string): string {
  const characters = Array.from(name);
  const display =
    characters.length > 80
      ? `${characters.slice(0, 60).join("")}…${characters.slice(-16).join("")}`
      : name;

  return JSON.stringify(display).replace(
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,
    (character) => `\\u{${character.codePointAt(0)?.toString(16)}}`,
  );
}

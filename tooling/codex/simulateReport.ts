import { hash } from "node:crypto";
import { z } from "zod";
import { Digest, parseObservations } from "../claude/reviewContext.ts";
import {
  assessEvidenceForReport,
  type ReviewBasis,
} from "../review/assessEvidence.ts";
import { Finding } from "../review/Finding.ts";
import { presentChecks } from "../review/presentChecks.ts";
import { toSourceCoverage } from "../review/readRepositoryContext.ts";
import { toSupportingCoverage } from "../review/readSupportingEvidence.ts";
import { ResponsibilityCoverage } from "../review/responsibilityCoverage.ts";
import {
  describeConflicts,
  describeSourceProblem,
  type SourceSelection,
  toRequirementsIdentity,
  toSourceBasis,
} from "../review/sourceSelection.ts";

import {
  isolationStop,
  type PreparedInput,
  readApproval,
  readPreparation,
} from "./reviewInput.ts";

const Reply = z.strictObject({
  inputSha256: Digest,
  isReviewComplete: z.boolean(),
  responsibilityCoverage: ResponsibilityCoverage.optional(),
  findings: z.array(Finding),
});

interface Scenario {
  readonly input: PreparedInput;
  readonly script: {
    readonly receivedPrompt: string;
    readonly reply: unknown;
    readonly recordedChecks: unknown;
  };
  readonly readCurrent: () => Promise<{
    readonly approval: unknown;
    readonly checks: unknown;
  }>;
}

const approvalRecovery =
  "Read the current approved requirements, repository source selection and check plan again from the trusted source.";

const limitation =
  "Simulated responses and check observations. No project checks ran.";

export async function simulateReport({ input, script, readCurrent }: Scenario) {
  const packet = readPreparation(input);
  const simulation = {
    source: "simulation",
    limitation,
    mandatoryReview: { kind: "blocked", reason: isolationStop },
  } as const;
  if (!packet) {
    return {
      ...simulation,
      kind: "withheld",
      checkReport: presentChecks(),
      evidence: undefined,
      reason:
        "Prepare the review again using the trusted comparison. The input did not come from one issued preparation.",
    } as const;
  }

  const { snapshot: identity, prompt, inputSha256, recheck } = packet;
  const proposal = Reply.safeParse(script.reply);
  const scope = {
    ...simulation,
    repository: identity.repository,
    comparison: identity.comparison,
    comparisonKind: identity.comparisonKind,
    requirements: identity.requirements,
    requirementsSource: toRequirementsIdentity(
      identity.sourceSelection,
      identity.requirements,
    ),
    sourceCoverage: toSourceCoverage(identity.repositoryContext),
    supportingCoverage: toSupportingCoverage(identity.supportingEvidence),
    packVersion: identity.packVersion,
    packDigest: identity.packDigest,
    policySha256: identity.policySha256,
    runtimeVersion: identity.runtimeVersion,
    requestedPolicy: identity.requestedPolicy,
    inputSha256,
    coveredFiles: identity.files.map(({ path }) => path),
    excludedLocalWork: identity.excludedLocalWork,
  } as const;

  if (!proposal.success) {
    return {
      ...scope,
      kind: "withheld",
      checkReport: presentChecks(),
      evidence: undefined,
      reason: "Supply a valid review reply with structured findings.",
    } as const;
  }
  if (
    script.receivedPrompt !== prompt ||
    proposal.data.inputSha256 !== inputSha256
  ) {
    return {
      ...scope,
      kind: "withheld",
      checkReport: presentChecks(),
      evidence: undefined,
      reason:
        "Repeat the simulation with a reply bound to the exact received input.",
    } as const;
  }

  const recordedChecks = parseObservations(script.recordedChecks);
  const current = await readCurrentEvidence(readCurrent);
  const freshness = await recheck();
  const report = assessEvidenceForReport({
    comparison: freshness.kind,
    currentConflict: current.conflict,
    recordedBasis: toBasis(identity),
    currentBasis: current.basis,
    inputSha256,
    recordedPlan: identity.checks,
    currentPlan: current.plan,
    recordedChecks,
    currentChecks: current.checks,
    findings: proposal.data.findings,
    findingBasis: identity,
    isReviewComplete: proposal.data.isReviewComplete,
    responsibilityCoverage: proposal.data.responsibilityCoverage,
    hasSupportingGaps: identity.supportingEvidence.status === "incomplete",
  });

  const { evidence } = report;
  const problems = [freshness.reason, current.problem].filter(
    (problem) => problem !== undefined,
  );
  return {
    ...scope,
    reason:
      [...problems, current.conflict]
        .filter((problem) => problem !== undefined)
        .join(" ") || undefined,
    kind: evidence.applicability === "current" ? "simulated" : "withheld",
    evidence: { ...evidence, nextSteps: [...problems, ...evidence.nextSteps] },
    checkReport: presentChecks(report),
  } as const;
}

async function readCurrentEvidence(readCurrent: Scenario["readCurrent"]) {
  try {
    const current = await readCurrent();
    const approval = readApproval(current.approval);
    return {
      basis: approval.success ? toBasis(approval.data) : undefined,
      plan: approval.data?.checks,
      conflict: describeConflicts(approval.data?.sourceSelection),
      problem: approval.success
        ? undefined
        : (describeSourceProblem(approval.error) ?? approvalRecovery),
      checks: parseObservations(current.checks),
    };
  } catch {
    return { problem: approvalRecovery };
  }
}

type Basis = Omit<ReviewBasis, "settingsSha256"> & {
  readonly runtimeVersion: string;
  readonly sourceSelection: SourceSelection;
};

function toBasis(approval: Basis) {
  return {
    requirements: approval.requirements,
    ...toSourceBasis(approval.sourceSelection),
    policySha256: approval.policySha256,
    packVersion: approval.packVersion,
    packDigest: approval.packDigest,
    settingsSha256: hash("sha256", JSON.stringify(approval.runtimeVersion)),
  };
}

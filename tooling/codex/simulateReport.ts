import { hash } from "node:crypto";
import { z } from "zod";
import { Digest, parseObservations } from "../claude/reviewContext.ts";
import { assessEvidence, type ReviewBasis } from "../review/assessEvidence.ts";

import {
  isolationStop,
  type PreparedInput,
  readApproval,
  readPreparation,
} from "./reviewInput.ts";

const Finding = z.strictObject({
  kind: z.enum(["blocker", "suggestion"]),
  location: z.string().min(1),
  impact: z.string().min(1),
  nextStep: z.string().min(1),
});
const Reply = z.strictObject({
  inputSha256: Digest,
  isReviewComplete: z.boolean(),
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
      evidence: undefined,
      reason:
        "Prepare the review again using the trusted comparison. The input did not come from one issued preparation.",
    } as const;
  }

  const { snapshot: identity, prompt, inputSha256, finish } = packet;
  const proposal = Reply.safeParse(script.reply);
  const scope = {
    ...simulation,
    repository: identity.repository,
    comparison: identity.comparison,
    comparisonKind: identity.comparisonKind,
    requirements: identity.requirements,
    packVersion: identity.packVersion,
    packDigest: identity.packDigest,
    policySha256: identity.policySha256,
    runtimeVersion: identity.runtimeVersion,
    requestedPolicy: identity.requestedPolicy,
    inputSha256,
    coveredFiles: identity.files.map(({ path }) => path),
    excludedLocalWork: identity.excludedLocalWork,
  } as const;

  if (
    script.receivedPrompt !== prompt ||
    !proposal.success ||
    proposal.data.inputSha256 !== inputSha256
  ) {
    return {
      ...scope,
      kind: "withheld",
      evidence: undefined,
      reason:
        "Repeat the simulation with a reply bound to the exact received input.",
    } as const;
  }

  const recordedChecks = parseObservations(script.recordedChecks);
  const current = await readCurrentEvidence(readCurrent);
  const comparison = await finish();
  const evidence = assessEvidence({
    comparison,
    recordedBasis: toBasis(identity),
    currentBasis: current?.basis,
    inputSha256,
    recordedPlan: identity.checks,
    currentPlan: current?.plan,
    recordedChecks,
    currentChecks: current?.checks,
    findings: proposal.data.findings,
    isReviewComplete: proposal.data.isReviewComplete,
  });

  return {
    ...scope,
    kind: evidence.applicability === "current" ? "simulated" : "withheld",
    evidence,
  } as const;
}

async function readCurrentEvidence(readCurrent: Scenario["readCurrent"]) {
  try {
    const current = await readCurrent();
    const approval = readApproval(current.approval);
    return {
      basis: approval.success ? toBasis(approval.data) : undefined,
      plan: approval.data?.checks,
      checks: parseObservations(current.checks),
    };
  } catch {
    return undefined;
  }
}

type Basis = Omit<ReviewBasis, "settingsSha256"> & {
  readonly runtimeVersion: string;
};

function toBasis(approval: Basis) {
  return {
    requirements: approval.requirements,
    policySha256: approval.policySha256,
    packVersion: approval.packVersion,
    packDigest: approval.packDigest,
    settingsSha256: hash("sha256", JSON.stringify(approval.runtimeVersion)),
  };
}

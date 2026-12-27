import { hash } from "node:crypto";
import { z } from "zod";
import {
  assessEvidenceForReport,
  type CheckObservation,
  type EvidenceAssessment,
  type Observations,
} from "../review/assessEvidence.ts";
import { Finding } from "../review/Finding.ts";
import { presentChecks } from "../review/presentChecks.ts";
import { toSourceCoverage } from "../review/readRepositoryContext.ts";
import {
  type SupportingCoverage,
  toSupportingCoverage,
} from "../review/readSupportingEvidence.ts";
import { ResponsibilityCoverage } from "../review/responsibilityCoverage.ts";
import {
  describeConflicts,
  toRequirementsIdentity,
} from "../review/sourceSelection.ts";
import {
  findNativeReply,
  handBackCheck,
  type NativeInvocation,
} from "./nativeInvocation.ts";
import {
  findPreparedSnapshot,
  type ReviewFreshness,
  type ReviewInput,
  recheckPreparedReview,
} from "./prepareReview.ts";
import {
  type CurrentReviewContext,
  Digest,
  parseObservations,
  type ReviewContext,
  readCurrentEvidence,
  toReviewBasis,
} from "./reviewContext.ts";
import { type ReviewPacket, serializeReview } from "./reviewPacket.ts";

const scope = "Offline scripted proof";
const Proposal = z.strictObject({
  inputSha256: Digest,
  isReviewComplete: z.boolean(),
  responsibilityCoverage: ResponsibilityCoverage.optional(),
  findings: z.array(Finding),
  summary: z.string().min(1),
});
export type Proposal = z.infer<typeof Proposal>;
type ObservedProposal = Readonly<Omit<Proposal, "findings">> & {
  readonly findings: ReadonlyArray<Readonly<Proposal["findings"][number]>>;
};

export type ObservedResult =
  | { readonly kind: "verified"; readonly proposal: ObservedProposal }
  | { readonly kind: "control"; readonly text: string }
  | { readonly kind: "rejected"; readonly reason: string };

interface VerifiedEvidence {
  readonly packet: ReviewPacket;
  readonly checks: Observations;
  readonly nativeInvocation?: NativeInvocation | undefined;
}

const verifiedResults = new WeakMap<ObservedResult, VerifiedEvidence>();
const Packet = z.strictObject({
  text: z.string().min(1),
  sha256: Digest,
  argumentBytes: z.number().int().positive(),
});
const TerminalNotice = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("control"), text: z.string() }),
  z.object({ kind: z.literal("rejected"), reason: z.string() }),
]);

export function verifyObservedResult(
  text: string,
  packet: ReviewPacket,
  recordedChecks: readonly CheckObservation[] = [],
): ObservedResult {
  return verifyResult({ text, packet, recordedChecks });
}

export function verifyNativeResult(
  invocation: NativeInvocation,
): ObservedResult {
  const reply = findNativeReply(invocation);
  if (!reply) {
    return { kind: "rejected", reason: nativeRecovery };
  }

  return verifyResult({
    text: reply.response,
    packet: reply.packet,
    recordedChecks: [],
    nativeInvocation: invocation,
  });
}

const nativeRecovery =
  "The native invocation evidence is missing or does not match. Repeat the selected comparison through the verified route in the isolated proof lab.";

interface VerifyResultInput {
  readonly text: string;
  readonly packet: ReviewPacket;
  readonly recordedChecks: readonly CheckObservation[];
  readonly nativeInvocation?: NativeInvocation | undefined;
}

function verifyResult(input: VerifyResultInput): ObservedResult {
  const { text, packet, recordedChecks, nativeInvocation } = input;
  try {
    const supplied = Packet.parse(packet);
    const proposal = Proposal.parse(JSON.parse(z.string().parse(text)));
    if (
      proposal.inputSha256 === supplied.sha256 &&
      hash("sha256", supplied.text) === supplied.sha256
    ) {
      const verified: ObservedResult = Object.freeze({
        kind: "verified",
        proposal: Object.freeze({
          ...proposal,
          findings: Object.freeze(
            proposal.findings.map((item) => Object.freeze(item)),
          ),
        }),
      });
      verifiedResults.set(verified, {
        packet: supplied,
        checks: parseObservations(recordedChecks),
        nativeInvocation,
      });
      return verified;
    }
  } catch {
    return {
      kind: "rejected",
      reason:
        "The native result did not carry a valid review proposal. Repeat the verified route in the proof lab.",
    };
  }

  return {
    kind: "rejected",
    reason:
      "The native result named a different review input. Repeat the selected comparison in the isolated proof lab.",
  };
}

interface FinishReportInput {
  readonly input: ReviewInput;
  readonly packet: ReviewPacket;
  readonly observed: ObservedResult;
  readonly readCurrent: () => Promise<CurrentReviewContext>;
}

export async function finishReport(
  options: FinishReportInput,
): Promise<ReviewDisposition> {
  const request = readReportRequest(options);
  if (!request) {
    return {
      kind: "withheld",
      checkReport: presentChecks(),
      scope,
      reason:
        "Supply a valid report request, packet and trusted current-evidence reader.",
    };
  }
  const { input, packet, observed, readCurrent } = request;
  const snapshot = findPreparedSnapshot(input);
  if (!snapshot) {
    return {
      kind: "withheld",
      checkReport: presentChecks(),
      scope,
      reason:
        "The serialized review input does not match a registered review preparation. Prepare the review again.",
    };
  }
  const packetProblem = findPacketProblem(snapshot, packet);
  if (packetProblem !== undefined) {
    return {
      kind: "withheld",
      scope,
      reason: packetProblem,
      checkReport: presentChecks(),
    };
  }
  const current = await readCurrentEvidence(readCurrent);
  const freshness = await recheckPreparedReview(input);
  if (!findPreparedSnapshot(input) || !matchesPacket(options, packet)) {
    return {
      kind: "withheld",
      checkReport: presentChecks(),
      scope,
      reason:
        "The prepared input or packet changed during the recheck. Prepare the review again.",
    };
  }

  return presentReport({ snapshot, freshness, current, packet, observed });
}

function readReportRequest(options: FinishReportInput) {
  try {
    const { input, packet, observed, readCurrent } = options;
    const parsed = Packet.safeParse(packet);

    return parsed.success && typeof readCurrent === "function"
      ? { input, packet: parsed.data, observed, readCurrent }
      : undefined;
  } catch {
    return undefined;
  }
}

function matchesPacket(options: FinishReportInput, packet: ReviewPacket) {
  const request = readReportRequest(options);

  return request !== undefined && samePacket(request.packet, packet);
}

function samePacket(first: ReviewPacket, second: ReviewPacket) {
  return (
    first.text === second.text &&
    first.sha256 === second.sha256 &&
    first.argumentBytes === second.argumentBytes
  );
}

interface PresentReportInput {
  readonly snapshot: ReviewInput;
  readonly freshness: ReviewFreshness;
  readonly current: Awaited<ReturnType<typeof readCurrentEvidence>>;
  readonly packet: ReviewPacket;
  readonly observed: ObservedResult;
}

function presentReport(input: PresentReportInput): BoundDisposition {
  const { snapshot, packet, freshness, current, observed } = input;
  const identity = toReviewIdentity(snapshot, packet.sha256);
  const currentConflict = describeConflicts(current.context?.sourceSelection);
  const recorded = verifiedResults.get(observed);
  if (
    recorded === undefined ||
    !samePacket(recorded.packet, packet) ||
    observed.kind !== "verified" ||
    observed.proposal.inputSha256 !== packet.sha256
  ) {
    return structuredClone<BoundDisposition>({
      kind: "withheld",
      checkReport: presentChecks(),
      ...identity,
      freshness,
      reason: [toWithholdingReason(observed), currentConflict]
        .filter(Boolean)
        .join(" "),
    });
  }

  const reading = bindNativeEvidence({ snapshot, current, recorded });
  if (reading.kind === "withheld") {
    return structuredClone<BoundDisposition>({
      kind: "withheld",
      checkReport: presentChecks(),
      ...identity,
      freshness,
      reason: [nativeRecovery, currentConflict].filter(Boolean).join(" "),
    });
  }

  const proposal = observed.proposal;
  const report = assessEvidenceForReport({
    comparison: freshness.kind === "blocked" ? "unverified" : freshness.kind,
    recordedBasis: toReviewBasis(snapshot),
    currentBasis: current.context && toReviewBasis(current.context),
    currentConflict,
    inputSha256: packet.sha256,
    recordedPlan: snapshot.checks,
    currentPlan: current.checkPlan,
    recordedChecks: reading.recordedChecks,
    currentChecks: reading.currentChecks,
    findings: proposal.findings,
    findingBasis: { ...snapshot, comparison: snapshot.change.comparison },
    isReviewComplete: proposal.isReviewComplete,
    responsibilityCoverage: proposal.responsibilityCoverage,
    hasSupportingGaps: snapshot.supportingEvidence.status === "incomplete",
  });
  const { evidence } = report;
  const assessment = {
    checkReport: presentChecks(report),
    evidence: {
      ...evidence,
      nextSteps: [...evidence.nextSteps, ...current.problems],
    },
    currentContext: current.context,
  };

  if (freshness.kind !== "current" || evidence.applicability !== "current") {
    return structuredClone<BoundDisposition>({
      kind: "withheld",
      ...identity,
      ...assessment,
      freshness,
      reason:
        freshness.kind === "blocked"
          ? freshness.reason
          : (currentConflict ??
            "Current applicability could not be established. Follow the evidence next steps."),
    });
  }

  return structuredClone<BoundDisposition>({
    kind: "review",
    ...identity,
    ...assessment,
    freshness,
    result: { inputSha256: proposal.inputSha256, verdict: evidence.verdict },
    coverage: {
      committedFiles: snapshot.change.changedFiles.map((file) => file.path),
      excludedLocalWork: snapshot.change.excludedLocalWork,
      toolControl:
        recorded.nativeInvocation === undefined
          ? "Scripted fixture observations"
          : snapshot.settings.route === "delegated"
            ? "Linked native role tool replies"
            : "Native skill invocation",
    },
    limitations: [
      "Scripted endpoint. Review quality and natural selection were not assessed.",
      "Coverage includes supplied changed blobs, submodule pointers and listed base documents. Supporting coverage lists selected unchanged files, including unavailable files, and known gaps.",
      "Independent review is disabled for regular developer use.",
    ],
  });
}

type BindNativeEvidenceInput = Pick<
  PresentReportInput,
  "snapshot" | "current"
> & {
  readonly recorded: VerifiedEvidence;
};

type BoundEvidence =
  | { readonly kind: "withheld" }
  | {
      readonly kind: "bound";
      readonly recordedChecks: Observations;
      readonly currentChecks: Observations | undefined;
    };

function bindNativeEvidence({
  snapshot,
  current,
  recorded,
}: BindNativeEvidenceInput): BoundEvidence {
  const nativePlan = snapshot.checks.find(({ name }) => name === handBackCheck);
  const currentPlan = current.checkPlan?.find(
    ({ name }) => name === handBackCheck,
  );
  const hasGenericNativeEvidence =
    hasGenericNativeCheck(recorded.checks) ||
    hasGenericNativeCheck(current.checks);
  if (
    !nativePlan &&
    !currentPlan &&
    !hasGenericNativeEvidence &&
    recorded.nativeInvocation === undefined &&
    current.nativeInvocation === undefined
  ) {
    return {
      kind: "bound",
      recordedChecks: recorded.checks,
      currentChecks: current.checks,
    };
  }

  const reply = findNativeReply(recorded.nativeInvocation);
  if (
    snapshot.settings.route === "direct" ||
    !nativePlan?.isRequired ||
    !reply ||
    current.nativeInvocation !== recorded.nativeInvocation
  ) {
    return { kind: "withheld" };
  }

  return {
    kind: "bound",
    recordedChecks: appendNativeCheck(recorded.checks, reply.check),
    currentChecks: appendNativeCheck(
      current.checks ?? parseObservations(undefined),
      reply.check,
    ),
  };
}

function appendNativeCheck(
  observations: Observations,
  check: CheckObservation,
): Observations {
  const hasReservedObservation = hasGenericNativeCheck(observations);
  if (hasReservedObservation) {
    return {
      ...observations,
      entries: [
        ...observations.entries.filter(({ name }) => name !== handBackCheck),
        check,
      ],
      invalidNames: [...new Set([...observations.invalidNames, handBackCheck])],
      hasInvalidEntries: true,
    };
  }

  return { ...observations, entries: [...observations.entries, check] };
}

function hasGenericNativeCheck(observations: Observations | undefined) {
  return (
    observations?.entries.some(({ name }) => name === handBackCheck) ||
    observations?.invalidNames.includes(handBackCheck) ||
    observations?.invalidBaseNames?.includes(handBackCheck)
  );
}

function toReviewIdentity(
  input: ReviewInput,
  inputSha256: string,
): ReviewIdentity {
  return {
    scope,
    repository: input.repository,
    comparison: input.change.comparison,
    comparisonKind: input.change.revisions.every(
      ({ resolved }) => resolved.kind === "pinned",
    )
      ? "pinned"
      : "tracked",
    requirements: input.requirements,
    requirementsSource: toRequirementsIdentity(
      input.sourceSelection,
      input.requirements,
    ),
    sourceCoverage: toSourceCoverage(input.repositoryContext),
    supportingCoverage: toSupportingCoverage(input.supportingEvidence),
    excludedLocalWork: input.change.excludedLocalWork,
    inputSha256,
    policySha256: input.policySha256,
    packVersion: input.packVersion,
    packSha256: input.packDigest,
    runtimeVersion: input.runtimeVersion,
    settings: input.settings,
    checkPlan: input.checks,
  };
}

function findPacketProblem(
  input: ReviewInput,
  packet: ReviewPacket,
): string | undefined {
  const serialized = serializeReview(input);
  if (serialized.kind === "blocked") {
    return serialized.reason;
  }
  if (serialized.packet.text !== packet.text) {
    return "The packet bytes differ from the serialized review input. Prepare the review again.";
  }
  if (serialized.packet.sha256 !== packet.sha256) {
    return "The packet digest differs from the recomputed digest. Prepare the review again.";
  }
  if (serialized.packet.argumentBytes !== packet.argumentBytes) {
    return "The packet argument size differs from the recomputed size. Prepare the review again.";
  }

  return undefined;
}

interface ReviewIdentity {
  readonly scope: string;
  readonly repository: ReviewInput["repository"];
  readonly comparison: ReviewInput["change"]["comparison"];
  readonly comparisonKind: "pinned" | "tracked";
  readonly requirements: ReviewInput["requirements"];
  readonly requirementsSource: ReturnType<typeof toRequirementsIdentity>;
  readonly sourceCoverage: ReturnType<typeof toSourceCoverage>;
  readonly supportingCoverage: SupportingCoverage;
  readonly excludedLocalWork: ReviewInput["change"]["excludedLocalWork"];
  readonly inputSha256: string;
  readonly policySha256: string;
  readonly packVersion: string;
  readonly packSha256: string;
  readonly runtimeVersion: string;
  readonly settings: ReviewInput["settings"];
  readonly checkPlan: ReviewInput["checks"];
}

interface ReviewCoverage {
  readonly committedFiles: readonly string[];
  readonly excludedLocalWork: ReviewInput["change"]["excludedLocalWork"];
  readonly toolControl: string;
}

export type ReviewDisposition = BoundDisposition | UnverifiedDisposition;

interface UnverifiedDisposition {
  readonly checkReport: readonly string[];
  readonly kind: "withheld";
  readonly scope: string;
  readonly reason: string;
}

interface ReviewResult {
  readonly inputSha256: string;
  verdict: EvidenceAssessment["verdict"];
}

type BoundDisposition = ReviewIdentity & {
  readonly checkReport: readonly string[];
} & (
    | {
        readonly kind: "review";
        readonly freshness: Extract<ReviewFreshness, { kind: "current" }>;
        readonly result: ReviewResult;
        readonly evidence: EvidenceAssessment;
        readonly currentContext: ReviewContext | undefined;
        readonly coverage: ReviewCoverage;
        readonly limitations: readonly string[];
      }
    | {
        readonly kind: "withheld";
        readonly freshness: ReviewFreshness;
        readonly reason: string;
        readonly evidence?: EvidenceAssessment;
        readonly currentContext?: ReviewContext | undefined;
      }
  );

function toWithholdingReason(observed: ObservedResult) {
  try {
    const notice = TerminalNotice.safeParse(observed);
    if (notice.success) {
      return notice.data.kind === "control"
        ? notice.data.text
        : notice.data.reason;
    }
  } catch {
    return "The native result is malformed. Repeat the verified route in the proof lab.";
  }

  return verifiedResults.has(observed)
    ? "The result names a different review input. Repeat the review for the selected comparison."
    : "The native result did not come from verification. Repeat the verified route in the proof lab.";
}

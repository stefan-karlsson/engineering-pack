import { z } from "zod";
import {
  type ReviewFreshness,
  type ReviewInput,
  recheckPreparedReview,
} from "./prepareReview.ts";
import { type ReviewPacket, serializeReview } from "./reviewPacket.ts";

const scope = "Offline scripted proof";
const Proposal = z.strictObject({
  inputSha256: z.string().regex(/^[0-9a-f]{64}$/),
  verdict: z.enum([
    "No blocking findings",
    "Changes requested",
    "Inconclusive",
  ]),
  summary: z.string().min(1),
});
export type Proposal = z.infer<typeof Proposal>;

export type ObservedResult =
  | { readonly kind: "verified"; readonly proposal: Readonly<Proposal> }
  | { readonly kind: "control"; readonly text: string }
  | { readonly kind: "rejected"; readonly reason: string };

const verifiedResults = new WeakSet<ObservedResult>();

export function verifyObservedResult(
  text: string,
  packet: ReviewPacket,
): ObservedResult {
  try {
    const proposal = Proposal.parse(JSON.parse(text));
    if (proposal.inputSha256 === packet.sha256) {
      const verified: ObservedResult = Object.freeze({
        kind: "verified",
        proposal: Object.freeze(proposal),
      });
      verifiedResults.add(verified);
      return verified;
    }
  } catch {
    return {
      kind: "rejected",
      reason: "The native result did not carry a complete review proposal.",
    };
  }

  return {
    kind: "rejected",
    reason: "The native result named a different review input.",
  };
}

interface FinishReportInput {
  readonly input: ReviewInput;
  readonly packet: ReviewPacket;
  readonly observed: ObservedResult;
}

export async function finishReport({
  input,
  packet,
  observed,
}: FinishReportInput): Promise<ReviewDisposition> {
  const freshness = await recheckPreparedReview(input);
  const packetProblem = findPacketProblem(input, packet);
  if (packetProblem !== undefined) {
    return { kind: "withheld", scope, reason: packetProblem };
  }
  if (freshness.kind === "blocked") {
    return { kind: "withheld", scope, reason: freshness.reason };
  }

  const identity = {
    scope,
    repository: input.repository,
    comparison: input.change.comparison,
    requirements: input.requirements,
    inputSha256: packet.sha256,
    packVersion: input.packVersion,
    packSha256: input.packDigest,
    runtimeVersion: input.runtimeVersion,
    settings: input.settings,
  };

  if (
    freshness.kind !== "current" ||
    observed.kind !== "verified" ||
    !verifiedResults.has(observed) ||
    observed.proposal.inputSha256 !== packet.sha256
  ) {
    return structuredClone<BoundDisposition>({
      kind: "withheld",
      ...identity,
      freshness,
      reason:
        freshness.kind === "current"
          ? toWithholdingReason(observed)
          : "The comparison could not be confirmed current.",
    });
  }

  return structuredClone<BoundDisposition>({
    kind: "review",
    ...identity,
    freshness,
    result: observed.proposal,
    coverage: {
      committedFiles: input.change.changedFiles.map((file) => file.path),
      excludedLocalWork: input.change.excludedLocalWork,
      toolControl:
        input.settings.route === "delegated"
          ? "Linked native role tool replies"
          : "Native skill invocation",
      checks: "No project checks executed",
    },
    limitations: [
      "Scripted endpoint. Review quality and natural selection were not assessed.",
      "Only supplied changed blobs and submodule pointers were covered.",
      "Independent review is disabled for regular developer use.",
    ],
  });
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
    return "The packet bytes differ from the serialized review input.";
  }
  if (serialized.packet.sha256 !== packet.sha256) {
    return "The packet digest differs from the recomputed digest.";
  }
  if (serialized.packet.argumentBytes !== packet.argumentBytes) {
    return "The packet argument size differs from the recomputed size.";
  }

  return undefined;
}

interface ReviewIdentity {
  readonly scope: string;
  readonly repository: ReviewInput["repository"];
  readonly comparison: ReviewInput["change"]["comparison"];
  readonly requirements: ReviewInput["requirements"];
  readonly inputSha256: string;
  readonly packVersion: string;
  readonly packSha256: string;
  readonly runtimeVersion: string;
  readonly settings: ReviewInput["settings"];
}

interface ReviewCoverage {
  readonly committedFiles: readonly string[];
  readonly excludedLocalWork: ReviewInput["change"]["excludedLocalWork"];
  readonly toolControl: string;
  readonly checks: string;
}

export type ReviewDisposition = BoundDisposition | UnverifiedDisposition;

interface UnverifiedDisposition {
  readonly kind: "withheld";
  readonly scope: string;
  readonly reason: string;
}

type BoundDisposition = ReviewIdentity &
  (
    | {
        readonly kind: "review";
        readonly freshness: Extract<ReviewFreshness, { kind: "current" }>;
        readonly result: Proposal;
        readonly coverage: ReviewCoverage;
        readonly limitations: readonly string[];
      }
    | {
        readonly kind: "withheld";
        readonly freshness: ReviewFreshness;
        readonly reason: string;
      }
  );

function toWithholdingReason(observed: ObservedResult): string {
  if (observed.kind === "control") {
    return observed.text;
  }

  if (observed.kind === "rejected") {
    return observed.reason;
  }

  return verifiedResults.has(observed)
    ? "The result names a different review input."
    : "The native result did not come from verification.";
}

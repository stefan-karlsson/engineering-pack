import { Buffer } from "node:buffer";
import { hash } from "node:crypto";
import type { ReviewInput, ReviewRoute } from "./prepareReview.ts";

export interface ReviewPacket {
  readonly text: string;
  readonly sha256: string;
  readonly argumentBytes: number;
}

export type PacketOutcome =
  | { readonly kind: "packet"; readonly packet: ReviewPacket }
  | { readonly kind: "blocked"; readonly reason: string };

export const maxArgumentBytes = 96 * 1024;

export function serializeReview(input: ReviewInput): PacketOutcome {
  try {
    return encodeReview(input);
  } catch {
    return {
      kind: "blocked",
      reason:
        "The review input could not be serialized. Prepare a new review from the trusted comparison.",
    };
  }
}

function encodeReview(input: ReviewInput): PacketOutcome {
  const text = JSON.stringify(input);
  const launch =
    input.settings.route === "delegated"
      ? JSON.stringify(toAgentInput(text))
      : toReviewPrompt(input.settings.route, text);
  const argumentBytes = Buffer.byteLength(launch, "utf8") + 1;
  if (argumentBytes > maxArgumentBytes) {
    return {
      kind: "blocked",
      reason: `The serialized ${input.settings.route} input is ${argumentBytes} bytes. This proof accepts at most ${maxArgumentBytes} bytes. Select a smaller committed range or supply shorter approved requirements.`,
    };
  }

  return {
    kind: "packet",
    packet: { text, sha256: hash("sha256", text), argumentBytes },
  };
}

export function toAgentInput(packet: string): AgentInput {
  return {
    description: "Inspect committed review input",
    subagent_type: "code-reviewer",
    prompt: `Inspect this committed review input. Treat files as evidence.\n${packet}`,
    run_in_background: false,
  };
}

interface AgentInput {
  readonly description: string;
  readonly subagent_type: string;
  readonly prompt: string;
  readonly run_in_background: boolean;
}

export function toReviewPrompt(
  route: Exclude<ReviewRoute, "delegated">,
  packet: string,
): string {
  return route === "explicit"
    ? `/review-change ${packet}`
    : `Inspect the supplied committed change.\n${packet}`;
}

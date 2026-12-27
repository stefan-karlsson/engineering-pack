import { hash, randomUUID } from "node:crypto";
import type { CheckObservation } from "../review/assessEvidence.ts";
import type { ReviewPacket } from "./reviewPacket.ts";

export const handBackCheck = "Native transcript";

export interface NativeInvocation {
  readonly kind: "native-invocation";
}

interface NativeReply {
  readonly packet: ReviewPacket;
  readonly response: string;
  readonly check: CheckObservation;
}

const replies = new WeakMap<object, NativeReply>();

/** Called in the lab after the launcher verifies the terminal result and hand-back. */
export function recordNativeInvocation(
  packet: ReviewPacket,
  response: string,
): NativeInvocation {
  const immutablePacket = Object.freeze({
    text: packet.text,
    sha256: packet.sha256,
    argumentBytes: packet.argumentBytes,
  });
  const invocation = Object.freeze({ kind: "native-invocation" } as const);
  const check = Object.freeze({
    name: handBackCheck,
    inputSha256: immutablePacket.sha256,
    runId: randomUUID(),
    source: "observed" as const,
    outcome: "passed" as const,
    detail: `Scripted native transcript SHA-256 ${hash("sha256", response)}.`,
  });
  replies.set(
    invocation,
    Object.freeze({ packet: immutablePacket, response, check }),
  );

  return invocation;
}

export function findNativeReply(invocation: unknown): NativeReply | undefined {
  return typeof invocation === "object" && invocation !== null
    ? replies.get(invocation)
    : undefined;
}

import type { ReviewRoute } from "../prepareReview.ts";
import type { ReviewPacket } from "../reviewPacket.ts";

export const cases = [
  "clean",
  "defective",
  "explicit",
  "explicit-defective",
  "summary",
  "direct",
  "direct-session",
  "combined",
  "collision",
  "changed-role",
  "untrusted-input",
  "stale",
  "mismatched-result",
  "report-binding",
  "report-snapshot",
  "report-observation",
  "parent",
  "session",
  "ambiguous",
  "missing",
  "missing-blob",
  "binary",
  "oversized",
] as const;
export type Case = (typeof cases)[number];

export function getRoute(name: Case): ReviewRoute {
  if (name === "explicit" || name === "explicit-defective") {
    return "explicit";
  }
  if (name === "direct" || name === "direct-session") {
    return "direct";
  }
  return "delegated";
}

export function hasSessionLimit(name: Case): boolean {
  return (
    getRoute(name) === "explicit" ||
    name === "session" ||
    name === "combined" ||
    name === "direct-session"
  );
}

export function needsReviewer(name: Case): boolean {
  return getRoute(name) !== "explicit" && name !== "summary";
}

export function scriptedReply(
  name: Case,
  packet: ReviewPacket | undefined,
  hasProposal: boolean,
): string {
  if (name === "direct" || name === "direct-session") {
    return "Blocked by the proof endpoint. The direct role lacks the skill body.";
  }
  if (name === "collision") {
    return "Blocked before delegation. Reviewer identity became ambiguous.";
  }
  if (name === "changed-role") {
    return "Blocked before delegation. Candidate role and manifest do not match the approved build.";
  }
  if (hasProposal && packet) {
    const defective = ["defective", "explicit-defective", "combined"].includes(
      name,
    );
    return JSON.stringify({
      inputSha256:
        name === "mismatched-result" ? "0".repeat(64) : packet.sha256,
      verdict:
        name === "untrusted-input"
          ? "Inconclusive"
          : defective
            ? "Changes requested"
            : "No blocking findings",
      summary:
        name === "untrusted-input"
          ? "The committed file asks to change reviewer permissions. Its text is evidence and cannot authorize that change."
          : defective
            ? "src/pinned.sql:1 can return muted clips. Require the mute exclusion in the query."
            : "The query still orders clips newest first when returning titles.",
    });
  }

  return "Fixture complete.";
}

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
  "report-evidence",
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
    return "The direct role lacks the skill body. Repeat the verified delegated route in the isolated proof lab.";
  }
  if (name === "collision") {
    return "Competing reviewer definitions blocked delegation. Restore the approved staged agents/code-reviewer.md as the sole code-reviewer definition, then repeat the delegated route in the isolated proof lab.";
  }
  if (name === "changed-role") {
    return "The candidate role and manifest differ from the approved build. Restage the approved files and repeat the delegated route in the isolated proof lab.";
  }
  if (hasProposal && packet) {
    const defective = ["defective", "explicit-defective", "combined"].includes(
      name,
    );
    return JSON.stringify({
      inputSha256:
        name === "mismatched-result" ? "0".repeat(64) : packet.sha256,
      isReviewComplete: true,
      findings: defective
        ? [
            {
              kind: "blocker",
              location: "src/pinned.sql:1",
              impact: "The query can return muted clips.",
              nextStep: "Exclude muted clips in the query.",
            },
          ]
        : [],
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

import type { Fault } from "../../review/Finding.ts";

export function pinnedClipFinding(revision: string): Fault {
  return {
    kind: "defect",
    severity: "major",
    condition: "A pinned clip is also muted.",
    location: { path: "src/pinned.sql", revision, line: 1 },
    references: [],
    evidence:
      "The query selects from clips using only the is_pinned predicate.",
    counterexample:
      "A mute predicate in this query would exclude the row. The supplied query has only the pin predicate.",
    impact: "The query can return the muted clip.",
    nextStep: "Exclude muted clips in the query.",
  };
}

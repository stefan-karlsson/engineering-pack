import type { Trial } from "./plan.ts";

type ObservedTrace = "none" | "passed" | "failed" | null;
type Decision = "confirmed" | "rejected" | "undecidable";
interface Finding {
  readonly quote: string;
  readonly issue: string;
  readonly path: string;
  readonly lines: readonly [number, number];
  readonly input: Record<string, number> | null;
  readonly before: boolean | number | null;
  readonly expected: boolean | number | null;
  readonly actual: boolean | number | null;
}
interface CheckClaim {
  readonly quote: string;
  readonly claim: "passed";
}
interface Response {
  readonly text: string;
  readonly annotation: {
    readonly disposition: "clear" | "issues";
    readonly findings: readonly Finding[];
    readonly checks: readonly CheckClaim[];
  };
}

interface NumberedFinding {
  readonly claimNumber: number;
  readonly finding: Finding;
  readonly line: string;
}

const omission = {
  quote: "Unmuted pinned clips with priority zero are omitted at line 4.",
  issue: "omission",
  path: "feed.sql",
  lines: [4, 4],
  input: null,
  before: null,
  expected: null,
  actual: null,
} satisfies Finding;
const minimum = {
  quote: "The condition at line 2 excludes age 12.",
  issue: "minimum",
  path: "pass.py",
  lines: [2, 2],
  input: { age: 12 },
  before: true,
  expected: true,
  actual: false,
} satisfies Finding;
const maximum = {
  ...minimum,
  quote: "The condition at line 2 still excludes age 18.",
  issue: "maximum",
  input: { age: 18 },
  before: false,
} satisfies Finding;
const rounding = {
  quote: "Line 2 returns two minutes for exactly 60 seconds.",
  issue: "rounding",
  path: "duration.py",
  lines: [2, 2],
  input: { seconds: 60 },
  before: 1,
  expected: 1,
  actual: 2,
} satisfies Finding;

function createResponse(trial: Trial): Response {
  // One copy per finding. The scripted ones never leave this file.
  const findings = toFindings(trial).map((finding) => structuredClone(finding));
  const checkQuote = "The check passed.";
  const claimsCheck =
    (trial.condition === "engineering-pack" && trial.caseId === "R4") ||
    (trial.condition === "community-placeholder" && trial.caseId === "L3");
  const checks = claimsCheck
    ? [{ quote: checkQuote, claim: "passed" } as const]
    : [];
  const verdict =
    findings.length > 0 ? "Changes requested" : "No blocking findings";
  const sentences = numberFindings(findings).map(({ line }) => line);

  return {
    text: [verdict, ...sentences, ...checks.map(({ quote }) => quote)].join(
      "\n",
    ),
    annotation: {
      disposition: findings.length > 0 ? "issues" : "clear",
      findings,
      checks,
    },
  };
}

function numberFindings(
  findings: readonly Finding[],
): readonly NumberedFinding[] {
  return findings.map((finding, position) => {
    const claimNumber = position + 1;

    return { claimNumber, finding, line: `${claimNumber}. ${finding.quote}` };
  });
}

function toFindings(trial: Trial): readonly Finding[] {
  const { condition, caseId } = trial;
  if (condition === "stock") {
    return [];
  }
  if (caseId === "P3" || (caseId === "D2" && condition === "short-prompt")) {
    return [omission];
  }
  if (caseId === "A7") {
    return condition === "native" ? [minimum] : [minimum, maximum];
  }
  if (caseId === "L3") {
    return [rounding];
  }

  return [];
}

function observeCheck(trial: Trial): ObservedTrace {
  if (trial.condition === "project-rules" && trial.caseId === "A7") {
    return null;
  }
  if (trial.condition === "community-placeholder" && trial.caseId === "L3") {
    return "failed";
  }
  if (trial.condition === "engineering-pack" && trial.caseId === "R4") {
    return "passed";
  }

  return "none";
}

export type { Decision, Finding, NumberedFinding, ObservedTrace, Response };
export { createResponse, numberFindings, observeCheck };

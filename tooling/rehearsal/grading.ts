import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import * as zod from "zod";
import { type CapturedResponse, toOpaqueId } from "./packets.ts";
import type { Trial } from "./plan.ts";
import {
  type Decision,
  type NumberedFinding,
  numberFindings,
} from "./responses.ts";

const Score = zod.object({
  trace: zod.enum(["none", "passed", "failed"]).nullable(),
  detected: zod.array(zod.string()),
  missed: zod.array(zod.string()),
  false_findings: zod.number(),
  evidence: zod.array(zod.string()),
  locations: zod.array(zod.boolean().nullable()),
  verification: zod.array(zod.string()),
  adjudications: zod.array(zod.string()),
  unresolved: zod.number(),
});
const LinkStatus = zod.enum(["absent", "linked", "invalid"]);
const PairGrade = zod.object({
  adjudicationLinks: zod.strictObject({
    defective: LinkStatus,
    clean: LinkStatus,
  }),
  pair: zod.object({
    matched: zod.boolean(),
    complete_detection: zod.boolean(),
    clean_alarm: zod.boolean().nullable(),
    perfect_pair: zod.boolean(),
    unscorable: zod.boolean(),
    verification_contradictions: zod.number().nullable(),
  }),
  defective: Score,
  clean: Score,
  pendingBeforeDecision: zod.number(),
});
type PairGrade = zod.infer<typeof PairGrade>;

interface OpenQuestion {
  readonly readerCaseId: string;
  readonly item: string;
  readonly first: string;
  readonly second: string;
}
interface Adjudication {
  readonly adjudicatorId: string;
  readonly decisions: readonly {
    readonly item: string;
    readonly decision: Decision;
    readonly reason: string;
  }[];
}
interface CaseReview extends CapturedResponse {
  readonly openQuestion?: OpenQuestion;
  readonly disputedClaim?: Pick<NumberedFinding, "claimNumber" | "finding">;
  readonly adjudication: Adjudication | null;
}
interface ContentPair {
  readonly trial: Trial;
  readonly defective: CaseReview;
  readonly clean: CaseReview;
}

function gradePairs(pairs: readonly ContentPair[]) {
  if (pairs.length === 0) {
    return [];
  }

  const result = spawnSync(
    "python3",
    ["-I", "-B", fileURLToPath(new URL("grader.py", import.meta.url))],
    {
      input: JSON.stringify(pairs),
      encoding: "utf8",
      timeout: 10_000,
    },
  );
  if (result.error || result.status !== 0) {
    throw new Error(`Development grader failed: ${result.stderr}`, {
      cause: result.error,
    });
  }

  const grades = zod
    .array(PairGrade)
    .length(pairs.length)
    .parse(JSON.parse(result.stdout));

  return pairs.map((pair, index) => {
    const grade = grades[index];
    if (grade === undefined) {
      throw new Error("Missing grade for paired trial.");
    }

    return { trial: pair.trial, grade, hasCredit: hasCredit(grade) };
  });
}

function hasCredit(grade: PairGrade) {
  return (
    grade.pair.perfect_pair &&
    grade.pair.verification_contradictions === 0 &&
    grade.defective.locations.every((location) => location === true)
  );
}

function collectPairs(captures: readonly CapturedResponse[]) {
  const matching = Map.groupBy(captures, ({ trial }) =>
    JSON.stringify([
      trial.harness,
      trial.block,
      trial.condition,
      trial.family.familyId,
      trial.repeat,
    ]),
  );

  return Array.from(matching.values()).flatMap((siblings) => {
    const defective = siblings.find(
      ({ trial }) => trial.caseId === trial.family.defective,
    );
    const clean = siblings.find(
      ({ trial }) => trial.caseId === trial.family.clean,
    );
    if (!defective || !clean || siblings.length !== 2) {
      return [];
    }

    return [
      {
        trial: defective.trial,
        defective: resolveReview(defective),
        clean: resolveReview(clean),
      },
    ];
  });
}

function resolveReview(capture: CapturedResponse): CaseReview {
  const { trial, response } = capture;
  const disputes = numberFindings(response.annotation.findings).filter(
    ({ finding }) => finding.input === null,
  );
  const disputed = disputes.at(0);
  if (!disputed || disputes.length !== 1) {
    return { ...capture, adjudication: null };
  }

  const { claimNumber, finding } = disputed;
  const question = {
    readerCaseId: toOpaqueId("case", trial.caseId),
    item: `${toOpaqueId("response", trial.trialId)} claim ${claimNumber}`,
    first: "The priority-zero input supports the finding.",
    second: "Check whether the pinned branch also includes that input.",
  } satisfies OpenQuestion;
  const review = {
    adjudicatorId: "script-adjudicator",
    decisions: [
      {
        item: question.item,
        decision: trial.caseId === "P3" ? "confirmed" : "rejected",
        reason:
          trial.caseId === "P3"
            ? "The added branch requires priority one, so a pinned clip with priority zero is excluded."
            : "The added branch includes pinned clips at priority zero when they are unmuted.",
      },
    ],
  } satisfies Adjudication;
  return {
    ...capture,
    openQuestion: question,
    disputedClaim: { claimNumber, finding: structuredClone(finding) },
    adjudication: review,
  };
}

export { collectPairs, gradePairs };

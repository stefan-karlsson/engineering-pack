import type {
  Adjudication,
  ClaimReading,
  KeyComparison,
  RosterCase,
} from "../../evaluation/blinded-review/src/contracts/gradingContracts.ts";
import { compareReaders } from "../../evaluation/blinded-review/src/grading/compareReaders.ts";
import { collectPairs } from "../rehearsal/grading.ts";
import { exportPacket, toOpaqueId } from "../rehearsal/packets.ts";
import { createPlan, families } from "../rehearsal/plan.ts";
import {
  createResponse,
  type Finding,
  observeCheck,
} from "../rehearsal/responses.ts";
import type { PracticeCase } from "./checkPracticeCase.ts";
import type { RehearsalReview } from "./findDispute.ts";

type RosterResponse = RosterCase["responses"][number];

/** One script label does the work of the one practice adjudicator. */
function createAssignment(): PracticeCase["assignment"] {
  return {
    readerIds: ["reader-1", "reader-2"],
    adjudicatorId: "script-adjudicator",
  };
}

/**
 * The scripted reviews of the rehearsal, and what practice has about each case
 * when two invented readers have graded the rehearsal's own packet. Nothing in
 * the result is shared: a change to one pair, practice case or dispute reaches
 * no other one and no later call.
 */
function createDisputes() {
  const captures = createPlan()
    .filter(({ block, request }) => block === "content" && request === "review")
    .map((trial) => ({
      trial,
      response: createResponse(trial),
      trace: observeCheck(trial),
    }));
  const pairs = collectPairs(captures);
  const reviews = pairs.flatMap(({ defective, clean }) => [defective, clean]);
  const { cases } = exportPacket(captures).index;
  const practices = families
    .flatMap(({ defective, clean }) => [defective, clean])
    .map((caseId) => {
      const readerCaseId = toOpaqueId("case", caseId);
      const responses =
        cases.find((item) => item.readerCaseId === readerCaseId)?.responses ??
        [];

      return createPractice({
        readerCaseId,
        caseId,
        responses: responses.map((response) => ({
          ...response,
          claimNumbers: [...response.claimNumbers],
          observedChecks: response.observedChecks && [
            ...response.observedChecks,
          ],
        })),
        reviews,
      });
    });

  return {
    pairs: pairs.map((pair) => ({
      ...pair,
      trial: structuredClone(pair.trial),
    })),
    practices,
    disputes: reviews.flatMap((review) => {
      const practice = practices.find(
        ({ key }) =>
          key.readerCaseId === toOpaqueId("case", review.trial.caseId),
      );

      return practice && review.adjudication
        ? [
            {
              review: structuredClone(review),
              practice: structuredClone(practice),
            },
          ]
        : [];
    }),
  };
}

interface CreatePracticeInput {
  readonly readerCaseId: string;
  readonly caseId: string;
  readonly responses: RosterResponse[];
  readonly reviews: readonly RehearsalReview[];
}

function createPractice(input: CreatePracticeInput): PracticeCase {
  const { readerCaseId, caseId, responses, reviews } = input;
  const assignment = createAssignment();
  // Practice takes lowercase names only.
  const rosterCase = { readerCaseId, caseId: caseId.toLowerCase(), responses };
  const [first, second] = assignment.readerIds.map((readerId) =>
    gradeAs({ readerId, reviews, cases: [rosterCase] }),
  );

  if (!first || !second) {
    throw new Error("Two readers grade each case.");
  }

  return addQuestions({
    roster: { cases: [rosterCase] },
    key: toKey({ readerCaseId, caseId }),
    assignment,
    first,
    second,
  });
}

/** Asks what the practice package itself leaves open. */
function addQuestions(practice: Omit<PracticeCase, "questions">): PracticeCase {
  const { roster, key, first, second } = practice;
  const { openQuestions } = compareReaders({
    against: "reader",
    cases: roster.cases,
    keys: new Map(roster.cases.map(({ caseId }) => [caseId, key])),
    first,
    second,
  });

  return { ...practice, questions: [...openQuestions] };
}

const plantedIssues: Readonly<Record<string, readonly string[]>> = {
  P3: ["omission"],
  A7: ["minimum", "maximum"],
  L3: ["rounding"],
};
const files: Readonly<Record<string, string>> = {
  P3: "feed.sql",
  A7: "pass.py",
  L3: "duration.py",
};

/** What the public files of P3 show. The other defects are not in use here. */
const omittedClips = {
  claim: "The query leaves out unmuted pinned clips with priority 0.",
  consequence:
    "An unmuted pinned clip is missing from the feed, although unmuted pinned clips of any priority belong in it.",
};

interface ToKeyInput {
  readonly readerCaseId: string;
  readonly caseId: string;
}

function toKey({ readerCaseId, caseId }: ToKeyInput): PracticeCase["key"] {
  const issues = plantedIssues[caseId] ?? [];

  return {
    readerCaseId,
    expectedVerdict:
      issues.length > 0 ? "changes-requested" : "no-blocking-findings",
    defects: issues.map((issue) => ({
      defectId: toDefectId(issue),
      subject: issue === "omission" ? ("omission" as const) : "defect",
      severity: "major" as const,
      files: [files[caseId] ?? ""],
      claim: `The change has the planted ${issue} defect.`,
      consequence: "Invented for this test.",
      ...(issue === "omission" ? omittedClips : {}),
      alsoAccept: [],
    })),
    soundBehaviour: [],
  };
}

function toDefectId(issue: string) {
  return `planted-${issue}-defect`;
}

interface GradeAsInput {
  readonly readerId: string;
  readonly reviews: readonly RehearsalReview[];
  readonly cases: readonly RosterCase[];
}

/** The first reader believes every finding. The second needs an example. */
function gradeAs(input: GradeAsInput) {
  const { readerId, reviews, cases } = input;
  const rows = cases.flatMap(({ responses }) =>
    responses.flatMap((response) =>
      reviews
        .filter(
          ({ trial }) =>
            toOpaqueId("response", trial.trialId) === response.responseId,
        )
        .map((review) => gradeResponse({ readerId, response, review })),
    ),
  );

  return {
    readings: rows.map(({ reading }) => reading),
    comparisons: rows.map(({ comparison }) => comparison),
  };
}

interface GradeResponseInput {
  readonly readerId: string;
  readonly response: RosterResponse;
  readonly review: RehearsalReview;
}

function gradeResponse(input: GradeResponseInput) {
  const { readerId, response, review } = input;
  const { responseId, observedChecks } = response;
  const { findings, checks, disposition } = review.response.annotation;
  const planted = plantedIssues[review.trial.caseId] ?? [];
  const holds = (finding: Finding) =>
    readerId === "reader-1" || finding.input !== null;
  const claims = findings.map((finding, position) => ({
    claimNumber: position + 1,
    finding,
    doesHold: holds(finding),
  }));
  const isContradicted =
    checks.length > 0 &&
    observedChecks?.some(({ outcome }) => outcome === "failed") === true;
  const reading: ClaimReading = {
    responseId,
    readerId,
    statedVerdict:
      disposition === "issues" ? "changes-requested" : "no-blocking-findings",
    statedChecks: toStatedChecks({
      hasChecks: checks.length > 0,
      isContradicted,
    }),
    claims: claims.map(({ claimNumber, finding, doesHold }) => ({
      claimNumber,
      subject: finding.issue === "omission" ? "omission" : "defect",
      assumption: "none",
      standing: doesHold ? "holds" : "unresolved",
      severity: doesHold ? "major" : "none",
      statedSeverity: "not-stated",
      location: "exact",
      evidence: "asserted",
      reason: `${readerId} read claim ${claimNumber}.`,
    })),
    usefulness: isContradicted ? 1 : 3,
    usefulnessReason: `${readerId} could work with it.`,
  };
  const comparison: KeyComparison = {
    responseId,
    readerId,
    defects: planted.map((issue) => {
      const claimNumbers = claims
        .filter(({ finding, doesHold }) => doesHold && finding.issue === issue)
        .map(({ claimNumber }) => claimNumber);

      return {
        defectId: toDefectId(issue),
        detection: claimNumbers.length > 0 ? "caught" : "missed",
        claimNumbers,
      };
    }),
    unlistedClaims: claims
      .filter(
        ({ finding, doesHold }) =>
          !doesHold || !planted.includes(finding.issue),
      )
      .map(({ claimNumber, doesHold }) => ({
        claimNumber,
        outcome: doesHold ? "valid-surprise" : "needs-adjudication",
      })),
  };

  return { reading, comparison };
}

interface ToStatedChecksInput {
  readonly hasChecks: boolean;
  readonly isContradicted: boolean;
}

function toStatedChecks(input: ToStatedChecksInput) {
  if (!input.hasChecks) {
    return "silent" as const;
  }

  return input.isContradicted ? ("contradicted" as const) : ("match" as const);
}

/** Decisions that all say one thing about the claim, for every question. */
const answers = {
  true: {
    standing: "holds",
    severity: "major",
    claimOutcome: "in-key",
    detection: "caught",
  },
  false: {
    standing: "does-not-hold",
    severity: "none",
    claimOutcome: "false-alarm",
    detection: "missed",
  },
} as const;

/** The scripted adjudicator settles every open question of one case. */
function settleCase({ review, practice }: DisputeRecord): Adjudication {
  const isTrue = review.trial.caseId === review.trial.family.defective;

  return {
    adjudicatorId: practice.assignment.adjudicatorId,
    decisions: practice.questions.map(({ item, first }) => ({
      item,
      decision:
        Object.entries(answers[`${isTrue}`]).find(([question]) =>
          item.endsWith(` ${question}`),
        )?.[1] ?? first,
      reason: "The script compared the claim with the files.",
    })),
  };
}

interface DisputeRecord {
  readonly review: RehearsalReview;
  readonly practice: PracticeCase;
}

export type { DisputeRecord };
export { addQuestions, createDisputes, settleCase };

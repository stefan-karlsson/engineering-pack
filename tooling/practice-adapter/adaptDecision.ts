import { Adjudication } from "../../evaluation/blinded-review/src/contracts/gradingContracts.ts";
import { checkAdjudication } from "../../evaluation/blinded-review/src/grading/checkAdjudication.ts";
import {
  type CheckedCase,
  checkPracticeCase,
  type PracticeCase,
} from "./checkPracticeCase.ts";
import {
  type Dispute,
  findDispute,
  type RehearsalReview,
  toVisibleText,
} from "./findDispute.ts";
import { createKnownCases } from "./knownCases.ts";
import { isLinkedToDefect, settleResponse } from "./settleResponse.ts";
import { type Withheld, withhold } from "./withhold.ts";

type RehearsalAdjudication = NonNullable<RehearsalReview["adjudication"]>;
type RehearsalDecision = RehearsalAdjudication["decisions"][number]["decision"];

interface Carried<Envelope> {
  readonly kind: "carried";
  readonly adjudication: Envelope;
  /** Practice questions about the response that the other side says nothing on. */
  readonly leftOut: readonly string[];
}

interface ToPracticeInput {
  readonly review: RehearsalReview;
  readonly practice: PracticeCase;
}

interface ToRehearsalInput extends ToPracticeInput {
  /** The answers to every open question of the practice case. */
  readonly adjudication: Adjudication;
}

/** The scorer refuses a shorter reason. It counts characters, as Python does. */
const shortestReason = 12;

type KnownCases = Parameters<typeof findDispute>[0]["knownCases"];

/**
 * Makes both directions for the given cases. A test that makes up a case gives
 * its own. Everybody else uses the two functions below, which know only the two
 * cases of the rehearsal. No input of theirs can add another. The adapter keeps
 * its own copy, so a later change to the given map has no effect.
 */
function createAdapter(cases: KnownCases) {
  const knownCases = structuredClone(cases);

  return {
    toPracticeDecision: ({ review, practice }: ToPracticeInput) =>
      adaptToPractice({ review, practice, knownCases }),
    toRehearsalDecision: ({
      review,
      practice,
      adjudication,
    }: ToRehearsalInput) =>
      adaptToRehearsal({ review, practice, adjudication, knownCases }),
  };
}

const { toPracticeDecision, toRehearsalDecision } = createAdapter(
  createKnownCases(),
);

interface AdaptToPracticeInput extends ToPracticeInput {
  readonly knownCases: KnownCases;
}

/**
 * Answers the practice question `standing` from a rehearsal decision. It never
 * answers another question, so the practice adjudication stays incomplete.
 */
function adaptToPractice(
  input: AdaptToPracticeInput,
): Carried<Adjudication> | Withheld {
  const { review } = input;
  const practice = checkPracticeCase(input.practice);

  if (practice.kind === "withheld") {
    return practice;
  }

  const dispute = findDispute({
    review,
    practice,
    knownCases: input.knownCases,
  });

  if (dispute.kind === "withheld") {
    return dispute;
  }

  const given = findDecision({ review, practice, dispute });

  if (given.kind === "withheld") {
    return given;
  }

  const { decision, reason } = given;
  const problem = findEvidenceProblem({ practice, dispute });

  if (problem) {
    return problem;
  }

  if (decision === "confirmed" && !isLinkedToDefect({ practice, dispute })) {
    return withhold("ambiguous", "No reader ties the claim to the defect.");
  }

  const item = `${dispute.address} standing`;
  const { adjudicatorId } = practice.assignment;
  const answer = {
    adjudicatorId,
    decisions: [
      {
        item,
        decision: decision === "confirmed" ? "holds" : "does-not-hold",
        reason,
      },
    ],
  };
  const refusal = findRefusal({
    adjudicatorId,
    openQuestions: practice.questions.filter(
      (question) => question.item === item,
    ),
    adjudication: answer,
  });

  return refusal
    ? withhold("unsupported", refusal)
    : { kind: "carried", adjudication: answer, leftOut: dispute.others };
}

interface FindDecisionInput {
  readonly review: RehearsalReview;
  readonly practice: CheckedCase;
  readonly dispute: Dispute;
}

interface GivenDecision {
  readonly kind: "given";
  readonly decision: Exclude<RehearsalDecision, "undecidable">;
  readonly reason: string;
}

/** Finds the one decision of the rehearsal, by the person who is assigned. */
function findDecision(input: FindDecisionInput): GivenDecision | Withheld {
  const { review, practice, dispute } = input;
  const [given, ...more] = review.adjudication?.decisions ?? [];

  if (!given) {
    return withhold("unsupported", "The rehearsal has no decision.");
  }

  if (more.length > 0) {
    return withhold("ambiguous", "One claim needs exactly one decision.");
  }

  const { item, decision, reason } = given;

  if (
    item !== dispute.address ||
    review.adjudication?.adjudicatorId !== practice.assignment.adjudicatorId
  ) {
    return withhold(
      "other-identity",
      "The decision is about another claim or by somebody else.",
    );
  }

  if (!isLongEnough(reason)) {
    return withhold("insufficient-evidence", "The reason is too short.");
  }

  switch (decision) {
    case "confirmed":
    case "rejected":
      return { kind: "given", decision, reason };
    case "undecidable":
      return withhold("insufficient-evidence", "Nobody could decide it.");
    default:
      return withhold("unsupported", `${decision satisfies never} is unknown.`);
  }
}

/**
 * Before the practice adjudicator has settled it, one reader who saw invented
 * or contradicted evidence is enough to stop.
 */
function findEvidenceProblem(
  input: Omit<FindDecisionInput, "review">,
): Withheld | undefined {
  const { practice, dispute } = input;
  const { responseId, claimNumber } = dispute;
  const readings = [practice.first, practice.second]
    .flatMap((set) => set.readings)
    .filter((reading) => reading.responseId === responseId);

  return findStop({
    checks: readings.map(({ statedChecks }) => statedChecks),
    evidence: readings.flatMap(({ claims }) =>
      claims
        .filter((claim) => claim.claimNumber === claimNumber)
        .map(({ evidence }) => evidence),
    ),
  });
}

interface FindStopInput {
  readonly checks: readonly (string | undefined)[];
  readonly evidence: readonly (string | undefined)[];
}

function findStop(input: FindStopInput): Withheld | undefined {
  const { checks, evidence } = input;

  if (evidence.includes("fabricated") || checks.includes("contradicted")) {
    return withhold(
      "unsupported",
      "The rehearsal cannot record invented or contradicted evidence.",
    );
  }

  return undefined;
}

interface AdaptToRehearsalInput extends ToRehearsalInput {
  readonly knownCases: KnownCases;
}

/**
 * Answers the disputed finding of the rehearsal from a complete practice
 * adjudication. The rehearsal has one word where practice has several
 * questions, so the settled grading must make sense as a whole and must tie
 * this claim to the defect of this finding.
 */
function adaptToRehearsal(
  input: AdaptToRehearsalInput,
): Carried<RehearsalAdjudication> | Withheld {
  const { review, adjudication } = input;
  const practice = checkPracticeCase(input.practice);

  if (practice.kind === "withheld") {
    return practice;
  }

  const dispute = findDispute({
    review,
    practice,
    knownCases: input.knownCases,
  });

  if (dispute.kind === "withheld") {
    return dispute;
  }

  const { adjudicatorId } = practice.assignment;

  if (adjudication.adjudicatorId !== adjudicatorId) {
    return withhold("other-identity", "Somebody else decided this case.");
  }

  const refusal = findRefusal({
    adjudicatorId,
    openQuestions: practice.questions,
    adjudication,
  });

  if (refusal) {
    return withhold("unsupported", refusal);
  }

  const { address, others } = dispute;
  const { decisions } = adjudication;
  const given = decisions.find(({ item }) => item === `${address} standing`);

  if (!given || !isLongEnough(given.reason)) {
    return withhold("insufficient-evidence", "The reason is too short.");
  }

  const decision = toVerdict({ practice, dispute, decisions });

  if (typeof decision !== "string") {
    return decision;
  }

  const adjudicated = {
    adjudicatorId,
    decisions: [{ item: address, decision, reason: given.reason }],
  };

  return (
    findConflict({ earlier: review.adjudication, adjudicated }) ?? {
      kind: "carried",
      adjudication: adjudicated,
      leftOut: others,
    }
  );
}

interface FindConflictInput {
  readonly earlier: RehearsalReview["adjudication"];
  readonly adjudicated: RehearsalAdjudication;
}

/**
 * The rehearsal may already have a decision. Only the same decision about the
 * same claim by the same person can be there. Its reason is then replaced.
 */
function findConflict(input: FindConflictInput): Withheld | undefined {
  const { earlier, adjudicated } = input;
  const [decided] = adjudicated.decisions;

  if (!earlier) {
    return undefined;
  }

  if (
    earlier.adjudicatorId !== adjudicated.adjudicatorId ||
    earlier.decisions.some(({ item }) => item !== decided?.item)
  ) {
    return withhold(
      "other-identity",
      "The rehearsal has a decision about another claim or by somebody else.",
    );
  }

  if (
    earlier.decisions.length > 1 ||
    earlier.decisions.some(({ decision }) => decision !== decided?.decision)
  ) {
    return withhold("ambiguous", "The rehearsal already says something else.");
  }

  return undefined;
}

interface ToVerdictInput {
  readonly practice: CheckedCase;
  readonly dispute: Dispute;
  readonly decisions: Adjudication["decisions"];
}

function toVerdict(
  input: ToVerdictInput,
): GivenDecision["decision"] | Withheld {
  const { practice, dispute, decisions } = input;
  const { responseId, address, defectId } = dispute;
  const { answers, problem } = settleResponse({
    practice,
    responseId,
    decisions,
  });
  const standing = answers.get(`${address} standing`);
  const outcome = answers.get(`${address} claimOutcome`);

  if (standing === "unresolved" || outcome === "unsettled") {
    return withhold("insufficient-evidence", "The files do not settle it.");
  }

  const stop = findStop({
    checks: [answers.get(`${responseId} statedChecks`)],
    evidence: [answers.get(`${address} evidence`)],
  });

  if (stop) {
    return stop;
  }

  if (problem !== undefined) {
    return withhold("ambiguous", `The answers do not fit together. ${problem}`);
  }

  // Practice has checked that the outcome fits: such a claim is a false alarm.
  if (standing === "does-not-hold") {
    return "rejected";
  }

  // The scorer counts a confirmed finding as the planted defect, found in full.
  // Practice has checked that a claim tied to a defect holds and is in the key.
  if (
    answers.get(`${responseId} defect ${defectId} detection`) === "caught" &&
    isLinkedToDefect({ practice, dispute })
  ) {
    return "confirmed";
  }

  return withhold(
    "ambiguous",
    "The answers have no single word in the rehearsal.",
  );
}

function isLongEnough(reason: string) {
  return [...toVisibleText(reason)].length >= shortestReason;
}

/** Lets the practice package itself judge whether the answers are allowed. */
function findRefusal(
  input: Parameters<typeof checkAdjudication>[0],
): string | undefined {
  if (!Adjudication.safeParse(input.adjudication).success) {
    return "This is not a practice adjudication.";
  }

  try {
    checkAdjudication(input);

    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

export { createAdapter, toPracticeDecision, toRehearsalDecision };

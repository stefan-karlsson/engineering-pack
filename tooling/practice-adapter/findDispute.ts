import { isDeepStrictEqual } from "node:util";
import { isProblem } from "../../evaluation/blinded-review/src/contracts/gradingContracts.ts";
import type { collectPairs } from "../rehearsal/grading.ts";
import { exportPacket } from "../rehearsal/packets.ts";
import { createPlan } from "../rehearsal/plan.ts";
import {
  createResponse,
  numberFindings,
  observeCheck,
} from "../rehearsal/responses.ts";
import type { CheckedCase } from "./checkPracticeCase.ts";
import type { KnownCase } from "./knownCases.ts";
import { type Withheld, withhold } from "./withhold.ts";

/** One response of the rehearsal, with its dispute and scripted decision. */
type RehearsalReview = ReturnType<typeof collectPairs>[number]["defective"];

interface FindDisputeInput {
  readonly review: RehearsalReview;
  readonly practice: CheckedCase;
  /** By the case identifier of the rehearsal. */
  readonly knownCases: ReadonlyMap<string, KnownCase>;
}

interface Dispute {
  readonly kind: "found";
  readonly responseId: string;
  readonly claimNumber: number;
  /** Names the claim in both formats. */
  readonly address: string;
  /** The planted defect that the finding describes. Null in a clean case. */
  readonly defectId: string | null;
  /** Practice asks other questions about the response too. */
  readonly others: readonly string[];
}

/**
 * Ties the exact case, response, finding and claim of the rehearsal to the same
 * response and claim in practice. The practice key must be the known one, in
 * every field.
 */
function findDispute(input: FindDisputeInput): Dispute | Withheld {
  const { review, practice, knownCases } = input;
  const { trial, openQuestion, disputedClaim } = review;
  const known = knownCases.get(trial.caseId);

  if (!openQuestion || !disputedClaim || !known) {
    return withhold("unsupported", "This is not a scripted dispute.");
  }

  const response = findResponse(input);

  if (!response || !isScriptedFinding(review)) {
    return withhold(
      "other-identity",
      "The case, response, claim and finding do not belong together.",
    );
  }

  const { responseId } = response;
  const { claimNumber } = disputedClaim;
  const address = `${responseId} claim ${claimNumber}`;
  const sides = [openQuestion.first, openQuestion.second].map(toVisibleText);

  if (
    openQuestion.item !== address ||
    openQuestion.readerCaseId !== practice.rosterCase.readerCaseId
  ) {
    return withhold("other-identity", "The question is about another claim.");
  }

  if (sides.includes("") || openQuestion.first === openQuestion.second) {
    return withhold("unsupported", "The scorer refuses this question.");
  }

  if (!isDeepStrictEqual(practice.key, known.key)) {
    return withhold("other-identity", "The key is not the one of this case.");
  }

  const items = practice.questions
    .map(({ item }) => item)
    .filter((item) => item.startsWith(`${responseId} `));

  if (!items.includes(`${address} standing`)) {
    return withhold("unsupported", "Practice did not ask whether it holds.");
  }

  if (
    ![practice.first, practice.second].every(({ readings }) =>
      readings.some(
        (reading) =>
          reading.responseId === responseId &&
          reading.claims.some(
            (claim) => claim.claimNumber === claimNumber && isProblem(claim),
          ),
      ),
    )
  ) {
    return withhold("ambiguous", "Not every reader took it for a problem.");
  }

  return {
    kind: "found",
    responseId,
    claimNumber,
    address,
    defectId: known.defectId,
    others: items.filter((item) => item !== `${address} standing`),
  };
}

/** Finds the response in the practice roster, with the same claims and checks. */
function findResponse(input: Omit<FindDisputeInput, "knownCases">) {
  const { review, practice } = input;
  const { rosterCase } = practice;
  const { trial, response, trace } = review;
  const planned = createPlan().find(({ trialId }) => trialId === trial.trialId);

  if (
    !isDeepStrictEqual(planned, trial) ||
    trace !== observeCheck(trial) ||
    rosterCase.caseId !== trial.caseId.toLowerCase()
  ) {
    return undefined;
  }

  try {
    const [found] = exportPacket([{ trial, response, trace }]).index.cases;

    return rosterCase.responses.find((item) =>
      isDeepStrictEqual(item, found?.responses[0]),
    );
  } catch {
    // The rehearsal refuses a text whose numbered lines are not its findings.
    return undefined;
  }
}

/** The finding must be the only open one, and the one that the script wrote. */
function isScriptedFinding({
  trial,
  response,
  disputedClaim,
}: RehearsalReview) {
  const open = numberFindings(response.annotation.findings)
    .filter(({ finding }) => finding.input === null)
    .map(({ claimNumber, finding }) => ({ claimNumber, finding }));

  return (
    isDeepStrictEqual(open, [disputedClaim]) &&
    createResponse(trial).annotation.findings.some((finding) =>
      isDeepStrictEqual(finding, disputedClaim?.finding),
    )
  );
}

/**
 * Drops white space and every control character at the ends. That is more than
 * Python drops, so a reason can be too short here and long enough there.
 */
function toVisibleText(text: string) {
  return text.replaceAll(/^[\s\p{Cc}]+|[\s\p{Cc}]+$/gu, "");
}

export type { Dispute, RehearsalReview };
export { findDispute, toVisibleText };

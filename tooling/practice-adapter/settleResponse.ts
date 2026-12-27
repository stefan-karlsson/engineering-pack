import {
  type Adjudication,
  ClaimReading,
  isProblem,
  KeyComparison,
} from "../../evaluation/blinded-review/src/contracts/gradingContracts.ts";
import { checkComparisons } from "../../evaluation/blinded-review/src/grading/checkComparisons.ts";
import { checkReadings } from "../../evaluation/blinded-review/src/grading/checkReadings.ts";
import { listAnswers } from "../../evaluation/blinded-review/src/grading/listAnswers.ts";
import type { CheckedCase } from "./checkPracticeCase.ts";
import type { Dispute } from "./findDispute.ts";

type GradedSet = CheckedCase["first"];

interface SettleResponseInput {
  readonly practice: CheckedCase;
  readonly responseId: string;
  /** An answer to every open question of the case. */
  readonly decisions: Adjudication["decisions"];
}

/**
 * Puts the agreed answers and the decisions about one response together. Then
 * it fills in both gradings with them, so the practice package can say whether
 * they still make sense as a whole.
 */
function settleResponse(input: SettleResponseInput) {
  const { practice, responseId, decisions } = input;
  const { first, second } = practice;
  // Where the two differ on something that counts, there is a decision.
  const answers = new Map([
    ...listAnswers(first).map(({ item, value }) => [item, value] as const),
    ...decisions.map(({ item, decision }) => [item, decision] as const),
  ]);

  return {
    answers,
    problem: [first, second]
      .map((set) => findProblem({ practice, responseId, answers, set }))
      .find((text) => text !== undefined),
  };
}

interface FindProblemInput {
  readonly practice: CheckedCase;
  readonly responseId: string;
  readonly answers: ReadonlyMap<string, string>;
  readonly set: GradedSet;
}

function findProblem(input: FindProblemInput): string | undefined {
  const { practice, responseId } = input;
  const { rosterCase, key } = practice;
  const reading = ClaimReading.safeParse(toSettledReading(input));
  const comparison = KeyComparison.safeParse(toSettledComparison(input));

  if (!reading.success || !comparison.success) {
    return [reading, comparison]
      .flatMap(({ error }) => error?.issues ?? [])
      .map(({ message }) => message)
      .join(" ");
  }

  const { readerId } = reading.data;
  const cases = [
    {
      ...rosterCase,
      responses: rosterCase.responses.filter(
        (response) => response.responseId === responseId,
      ),
    },
  ];

  try {
    checkReadings({ readerId, cases, readings: [reading.data] });
    checkComparisons({
      readerId,
      cases,
      keys: new Map([[rosterCase.caseId, key]]),
      readings: [reading.data],
      comparisons: [comparison.data],
    });

    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

function toSettledReading(input: FindProblemInput) {
  const { responseId, answers, set } = input;
  const reading = set.readings.find((item) => item.responseId === responseId);

  return {
    ...reading,
    statedChecks: answers.get(`${responseId} statedChecks`),
    claims: reading?.claims.map((claim) => {
      const address = `${responseId} claim ${claim.claimNumber}`;
      const standing = answers.get(`${address} standing`);

      return {
        ...claim,
        standing,
        severity: answers.get(`${address} severity`),
        evidence: answers.get(`${address} evidence`),
        location: toLocation({ claim, standing }),
      };
    }),
  };
}

interface ToLocationInput {
  readonly claim: ClaimReading["claims"][number];
  readonly standing: string | undefined;
}

/** Nobody settles the location. It only follows whether the claim holds. */
function toLocation({ claim, standing }: ToLocationInput) {
  if (standing === "does-not-hold" || !isProblem(claim)) {
    return "not-applicable";
  }

  return claim.location === "not-applicable" ? "missing" : claim.location;
}

function toSettledComparison(input: FindProblemInput) {
  const { practice, responseId, answers, set } = input;
  const reading = set.readings.find((item) => item.responseId === responseId);

  return {
    responseId,
    readerId: reading?.readerId,
    defects: practice.key.defects.map(({ defectId }) => {
      const detection = answers.get(
        `${responseId} defect ${defectId} detection`,
      );

      return {
        defectId,
        detection,
        claimNumbers:
          detection === "missed"
            ? []
            : (listLinks({ practice, responseId, defectId })[0] ?? []),
      };
    }),
    unlistedClaims: (reading?.claims ?? [])
      .filter(isProblem)
      .flatMap(({ claimNumber }) => {
        const outcome = answers.get(
          `${responseId} claim ${claimNumber} claimOutcome`,
        );

        return outcome === "in-key"
          ? []
          : [
              {
                claimNumber,
                outcome:
                  outcome === "unsettled" ? "needs-adjudication" : outcome,
              },
            ];
      }),
  };
}

interface ListLinksInput {
  readonly practice: CheckedCase;
  readonly responseId: string;
  readonly defectId: string;
}

/** The claims that each reader who saw the defect in the response names. */
function listLinks(input: ListLinksInput) {
  const { practice, responseId, defectId } = input;

  return [practice.first, practice.second]
    .flatMap(({ comparisons }) => comparisons)
    .filter((comparison) => comparison.responseId === responseId)
    .flatMap(({ defects }) => defects)
    .filter((defect) => defect.defectId === defectId)
    .map(({ claimNumbers }) => claimNumbers)
    .filter((claimNumbers) => claimNumbers.length > 0);
}

interface IsLinkedInput {
  readonly practice: CheckedCase;
  readonly dispute: Dispute;
}

/**
 * Tells whether the readers tie the disputed claim, and only that claim, to the
 * defect of the finding. At least one reader does, and nobody names another
 * claim for it. Practice lets a reader tie a claim to one defect at most.
 */
function isLinkedToDefect(input: IsLinkedInput) {
  const { practice, dispute } = input;
  const { responseId, claimNumber, defectId } = dispute;

  if (defectId === null) {
    return false;
  }

  const links = listLinks({ practice, responseId, defectId });

  return (
    links.length > 0 &&
    links.every((numbers) => numbers.join() === String(claimNumber))
  );
}

export { isLinkedToDefect, settleResponse };

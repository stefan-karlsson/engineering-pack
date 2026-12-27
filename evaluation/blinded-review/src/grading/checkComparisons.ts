import type { CaseKey } from '../contracts/caseContracts.ts';
import type {
  ClaimReading,
  KeyComparison,
  RosterCase,
} from '../contracts/gradingContracts.ts';
import { checkCoverage, listProblemClaims } from './checkReadings.ts';

/** The part of a key that the second pass uses. */
type ComparedKey = Pick<CaseKey, 'defects' | 'soundBehaviour'>;

interface CheckComparisonsInput {
  readonly readerId: string;
  readonly cases: readonly RosterCase[];
  /** By the case identifier of the curator. */
  readonly keys: ReadonlyMap<string, ComparedKey>;
  /** The locked first pass of the same reader. */
  readonly readings: readonly ClaimReading[];
  readonly comparisons: readonly KeyComparison[];
}

/** Refuses a second pass that does not follow from the first pass and the key. */
function checkComparisons(input: CheckComparisonsInput) {
  const { readerId, cases, keys, readings, comparisons } = input;
  checkCoverage({
    what: 'comparison',
    readerId,
    responseIds: cases.flatMap(({ responses }) =>
      responses.map(({ responseId }) => responseId),
    ),
    rows: comparisons,
  });
  const problems = cases.flatMap(({ caseId, responses }) =>
    responses.flatMap(({ responseId }) => {
      const key = keys.get(caseId);
      const reading = readings.find((item) => item.responseId === responseId);
      const comparison = comparisons.find(
        (item) => item.responseId === responseId,
      );

      return key && reading && comparison
        ? listProblems({ key, reading, comparison }).map(
            (problem) => `${responseId}: ${problem}`,
          )
        : [`${responseId}: the key or the first pass is missing.`];
    }),
  );

  if (problems.length > 0) {
    throw new Error(`The second pass of ${readerId}. ${problems.join(' ')}`);
  }
}

interface GradedResponse {
  readonly key: ComparedKey;
  readonly reading: ClaimReading;
  readonly comparison: KeyComparison;
}

function listProblems(input: GradedResponse) {
  const { key, reading, comparison } = input;
  const compared = comparison.defects.map(({ defectId }) => defectId);
  const planted = key.defects.map(({ defectId }) => defectId);
  const claims = listProblemClaims(reading);
  const linked = comparison.defects.flatMap(({ claimNumbers }) => claimNumbers);
  const placed = [
    ...linked,
    ...comparison.unlistedClaims.map(({ claimNumber }) => claimNumber),
  ];
  const isPlacedOnce =
    placed.toSorted((left, right) => left - right).join() ===
    claims.map(({ claimNumber }) => claimNumber).join();
  const unheld = linked.filter(
    (number) =>
      claims.find(({ claimNumber }) => claimNumber === number)?.standing !==
      'holds',
  );

  return [
    ...(compared.toSorted().join() === planted.toSorted().join()
      ? []
      : ['Compare each defect in the key once.']),
    ...(isPlacedOnce
      ? []
      : ['Place each defect or omission claim once, and no other claim.']),
    ...unheld.map(
      (number) => `Claim ${number} does not hold, so it cannot catch a defect.`,
    ),
    ...listOutcomeProblems(input),
  ];
}

const outcomeByStanding = {
  holds: 'valid-surprise',
  'does-not-hold': 'false-alarm',
  unresolved: 'needs-adjudication',
} as const;

/** A dispute with the key comes first. Then the first pass decides. */
function listOutcomeProblems(input: GradedResponse) {
  const { key, reading, comparison } = input;

  return comparison.unlistedClaims.flatMap((unlisted) => {
    const { claimNumber, outcome, keyDispute } = unlisted;
    const claim = reading.claims.find(
      (item) => item.claimNumber === claimNumber,
    );

    if (!claim) {
      return [];
    }

    if (keyDispute) {
      return key.defects.length + key.soundBehaviour.length > 0
        ? []
        : [`Claim ${claimNumber} disputes a key that says nothing.`];
    }

    return outcome === outcomeByStanding[claim.standing]
      ? []
      : [
          `Claim ${claimNumber} should be ${outcomeByStanding[claim.standing]}.`,
        ];
  });
}

export type { ComparedKey };
export { checkComparisons };

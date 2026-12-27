import type {
  ClaimReading,
  KeyComparison,
  ReaderComparison,
  RosterCase,
} from '../contracts/gradingContracts.ts';
import { type ComparedKey, checkComparisons } from './checkComparisons.ts';
import { checkReadings } from './checkReadings.ts';
import { listAnswers } from './listAnswers.ts';
import { measureAgreement } from './measureAgreement.ts';

/** The reader identifier of the agreed answers to the practice set. */
const referenceReaderId = 'answer-key';

/** Both passes of one reader. */
interface GradedSet {
  readonly readings: readonly ClaimReading[];
  readonly comparisons: readonly KeyComparison[];
}

interface CompareReadersInput {
  /** `reference` compares one reader to the agreed practice answers. */
  readonly against: 'reader' | 'reference';
  readonly cases: readonly RosterCase[];
  readonly keys: ReadonlyMap<string, ComparedKey>;
  readonly first: GradedSet;
  readonly second: GradedSet;
}

/**
 * Compares every decision of two complete gradings. Reasons are not measured,
 * because people must compare those themselves. The same text is listed.
 */
function compareReaders(input: CompareReadersInput): ReaderComparison {
  const { against, cases, keys, first, second } = input;
  const readerIds = [first, second].map(getReaderId);
  checkOpponents({ against, readerIds });

  for (const [index, { readings, comparisons }] of [first, second].entries()) {
    const readerId = readerIds[index] ?? '';
    checkReadings({ readerId, cases, readings });
    checkComparisons({ readerId, cases, keys, readings, comparisons });
  }

  const readerCaseIds = new Map(
    cases.flatMap(({ readerCaseId, responses }) =>
      responses.map(({ responseId }) => [responseId, readerCaseId]),
    ),
  );

  return {
    against,
    readerIds: [getReaderId(first), getReaderId(second)],
    questions: [
      ...measureAgreement({
        first: listAnswers(first),
        second: listAnswers(second),
      }),
    ],
    matchingReasons:
      against === 'reader' ? listMatchingReasons({ first, second }) : [],
    openQuestions:
      against === 'reader'
        ? listOpenQuestions({ first, second }).map(
            ({ responseId, ...item }) => ({
              readerCaseId: readerCaseIds.get(responseId) ?? '',
              ...item,
            }),
          )
        : [],
  };
}

function getReaderId(graded: GradedSet) {
  const [reading] = graded.readings;

  if (!reading) {
    throw new Error('A grading without readings cannot be compared.');
  }

  return reading.readerId;
}

interface OpponentsInput {
  readonly against: CompareReadersInput['against'];
  readonly readerIds: readonly string[];
}

function checkOpponents(input: OpponentsInput) {
  const { against, readerIds } = input;
  const [first, second] = readerIds;

  if (first === second) {
    throw new Error('A reader cannot be compared with themselves.');
  }

  const isReference = [first, second].map((id) => id === referenceReaderId);
  const expected = against === 'reference' ? [false, true] : [false, false];

  if (isReference.join() !== expected.join()) {
    throw new Error(
      against === 'reference'
        ? 'Compare a reader with the agreed answers, in that order.'
        : 'The agreed answers are not a reader.',
    );
  }
}

interface GradedPair {
  readonly first: GradedSet;
  readonly second: GradedSet;
}

/**
 * Lists the reasons that are the same text in both gradings. Two people can
 * write the same short sentence, so this is a question and not a verdict.
 */
function listMatchingReasons(input: GradedPair) {
  const second = new Map(listReasons(input.second));

  return listReasons(input.first)
    .filter(([item, reason]) => second.get(item) === reason)
    .map(([item]) => item);
}

function listReasons({ readings }: GradedSet) {
  return readings.flatMap(({ responseId, usefulnessReason, claims }) => [
    [`${responseId} usefulness`, toPlainText(usefulnessReason)] as const,
    ...claims.map(
      ({ claimNumber, reason }) =>
        [`${responseId} claim ${claimNumber}`, toPlainText(reason)] as const,
    ),
  ]);
}

function toPlainText(text: string) {
  return text
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Differences in these answers go to the adjudicator. */
const settledQuestions = [
  'standing',
  'severity',
  'evidence',
  'statedChecks',
  'detection',
  'claimOutcome',
];

/**
 * Lists what the adjudicator settles: differences that change a score, and
 * every claim that is new, uncertain or in dispute, even if both agree.
 */
function listOpenQuestions(input: GradedPair) {
  const second = new Map(
    listAnswers(input.second).map((answer) => [answer.item, answer.value]),
  );

  return listAnswers(input.first)
    .filter(({ question }) => settledQuestions.includes(question))
    .map(({ item, value }) => ({
      responseId: item.slice(0, item.indexOf(' ')),
      item,
      first: value,
      second: second.get(item) ?? '',
    }))
    .filter(
      (pair) =>
        pair.first !== pair.second ||
        ['valid-surprise', 'needs-adjudication'].includes(pair.first),
    );
}

export type { GradedSet };
export { compareReaders };

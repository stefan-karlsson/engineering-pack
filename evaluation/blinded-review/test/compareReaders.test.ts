import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  compareReaders,
  type GradedSet,
} from '../src/grading/compareReaders.ts';
import { measureAgreement } from '../src/grading/measureAgreement.ts';
import { readPractice, toReader } from './support/readPractice.ts';

const { cases, keys, reference } = await readPractice();
const first = toReader(reference, 'reader-1');
const second = toReader(reference, 'reader-2');

function compare(left: GradedSet, right: GradedSet) {
  return compareReaders({
    against: 'reader',
    cases,
    keys,
    first: left,
    second: right,
  });
}

function findQuestion(result: ReturnType<typeof compare>, question: string) {
  const found = result.questions.find((item) => item.question === question);
  assert.ok(found, question);

  return found;
}

test('counts every decision of both passes', () => {
  const { questions } = compare(first, second);

  assert.equal(
    questions.every(({ items, agreed }) => items === agreed),
    true,
  );
  assert.deepEqual(
    questions.map(({ question, items }) => [question, items]),
    [
      ['statedVerdict', 15],
      ['statedChecks', 15],
      ['usefulness', 15],
      ['subject', 18],
      ['assumption', 18],
      ['standing', 18],
      ['severity', 18],
      ['statedSeverity', 18],
      ['location', 18],
      ['evidence', 18],
      ['repeatsClaim', 18],
      ['claimOutcome', 18],
      ['keyDispute', 18],
      ['detection', 8],
      ['linkedClaims', 8],
      ['severity of findings', 9],
      ['location of findings', 9],
    ],
  );
});

test('incompatible gradings are not a perfect match', () => {
  const other: GradedSet = {
    ...second,
    readings: second.readings.map((reading) => ({
      ...reading,
      claims: reading.claims.map(({ repeatsClaim: _, ...claim }) => ({
        ...claim,
        statedSeverity:
          claim.statedSeverity === 'minor'
            ? ('major' as const)
            : ('minor' as const),
      })),
    })),
  };
  const result = compare(first, other);

  assert.equal(findQuestion(result, 'statedSeverity').agreed, 0);
  assert.equal(findQuestion(result, 'repeatsClaim').agreed, 17);
});

test('a difference in detection shows and goes to the adjudicator', () => {
  const other: GradedSet = {
    ...second,
    comparisons: second.comparisons.map((comparison) =>
      comparison.responseId === 'r-f412'
        ? {
            ...comparison,
            defects: comparison.defects.map((defect) => ({
              ...defect,
              detection: 'caught' as const,
            })),
          }
        : comparison,
    ),
  };
  const result = compare(first, other);
  const [difference] = findQuestion(result, 'detection').disagreements;

  assert.deepEqual(difference, {
    item: 'r-f412 defect export-drops-last-page detection',
    first: 'partly',
    second: 'caught',
  });
  assert.equal(
    result.openQuestions.some(({ item }) => item === difference?.item),
    true,
  );
});

test('a difference about a claimed check goes to the adjudicator', () => {
  const other: GradedSet = {
    ...second,
    readings: second.readings.map((reading) =>
      reading.responseId === 'r-a8c3'
        ? { ...reading, statedChecks: 'none' as const }
        : reading,
    ),
  };

  assert.deepEqual(
    compare(first, other).openQuestions.filter(({ item }) =>
      item.endsWith('statedChecks'),
    ),
    [
      {
        readerCaseId: 'loan-2',
        item: 'r-a8c3 statedChecks',
        first: 'contradicted',
        second: 'none',
      },
    ],
  );
});

test('new and uncertain claims go to the adjudicator without a difference', () => {
  assert.deepEqual(
    compare(first, second)
      .openQuestions.map(({ item, first: value }) => `${item} ${value}`)
      .toSorted(),
    [
      'r-2e95 claim 2 claimOutcome needs-adjudication',
      'r-5d27 claim 1 claimOutcome needs-adjudication',
      'r-61bd claim 1 claimOutcome valid-surprise',
      'r-7c1e claim 2 claimOutcome needs-adjudication',
      'r-93ab claim 1 claimOutcome needs-adjudication',
    ],
  );
});

test('the order of rows and claims does not matter', () => {
  const reversed: GradedSet = {
    readings: second.readings
      .map((reading) => ({ ...reading, claims: reading.claims.toReversed() }))
      .toReversed(),
    comparisons: second.comparisons.toReversed(),
  };

  assert.equal(
    compare(first, reversed).questions.every(
      ({ disagreements }) => disagreements.length === 0,
    ),
    true,
  );
});

test('refuses the same reader and the agreed answers as a reader', () => {
  assert.throws(() => compare(first, first), /with themselves/);
  assert.throws(() => compare(reference, first), /not a reader/);
  assert.throws(() => compare(first, reference), /not a reader/);
});

test('lists reasons in the same words and keeps the numbers', () => {
  const renamed: GradedSet = {
    readings: first.readings.map((row) => ({
      ...row,
      readerId: 'reader-2',
      claims: row.claims.map((claim) => ({
        ...claim,
        statedSeverity:
          row.responseId === 'r-7c1e'
            ? ('minor' as const)
            : claim.statedSeverity,
      })),
    })),
    comparisons: second.comparisons,
  };
  const result = compare(first, renamed);

  assert.equal(result.matchingReasons.length, 15 + 18);
  assert.equal(findQuestion(result, 'statedSeverity').agreed, 16);
  assert.equal(findQuestion(result, 'statedSeverity').disagreements.length, 2);
  assert.equal(findQuestion(result, 'usefulness').agreed, 15);
});

test('compares with the agreed answers only when asked to', () => {
  const input = { cases, keys, against: 'reference' as const };
  const result = compareReaders({ ...input, first, second: reference });

  assert.equal(result.against, 'reference');
  assert.deepEqual(result.openQuestions, []);
  assert.throws(
    () => compareReaders({ ...input, first, second }),
    /with the agreed answers/,
  );
  assert.throws(
    () => compareReaders({ ...input, first: reference, second: reference }),
    /with themselves/,
  );
});

test('refuses duplicates, gaps, mixed readers and empty gradings', () => {
  const [row, ...rest] = second.readings;
  const [other] = first.readings;
  assert.ok(row && other);

  for (const readings of [
    [row, row, ...rest.slice(1)],
    [{ ...row, usefulness: 1 }, row, ...rest],
    rest,
    [...rest, other],
    [],
  ]) {
    assert.throws(() => compare(first, { ...second, readings }));
    assert.throws(() => compare({ ...second, readings }, first));
  }
  for (const comparisons of [[], second.comparisons.slice(1)]) {
    assert.throws(
      () => compare(first, { ...second, comparisons }),
      /exactly one comparison/,
    );
  }
});

test('corrects for chance and leaves kappa undefined for one answer', () => {
  const toAnswers = (values: readonly string[]) =>
    values.map((value, index) => ({
      question: 'usefulness',
      item: `r-${index} usefulness`,
      value,
    }));
  const [mixed] = measureAgreement({
    first: toAnswers(['1', '1', '2', '2']),
    second: toAnswers(['1', '2', '2', '2']),
  });
  const [same] = measureAgreement({
    first: toAnswers(['3', '3']),
    second: toAnswers(['3', '3']),
  });

  assert.equal(mixed?.agreed, 3);
  assert.equal(mixed?.kappa, 0.5);
  assert.deepEqual(mixed?.unusedAnswers, ['3', '4']);
  assert.equal(same?.kappa, null);
  assert.deepEqual(same?.unusedAnswers, ['1', '2', '4']);
});

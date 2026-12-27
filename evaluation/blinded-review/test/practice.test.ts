import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import type { GradedSet } from '../src/grading/compareReaders.ts';
import { checkPractice } from '../src/practice/checkPractice.ts';
import { listPracticeProblems } from '../src/practice/listPracticeProblems.ts';
import { readPracticeBar } from '../src/practice/readPracticeBar.ts';
import {
  practiceBar,
  team,
  writeJson,
  writePractice,
} from './support/createBatch.ts';
import { createScratch } from './support/createScratch.ts';
import { readPractice, toReader } from './support/readPractice.ts';

const { reference, adjudication } = await readPractice();

interface PracticeRun {
  readonly second?: GradedSet;
  readonly bar?: object;
  readonly adjudication?: object;
}

async function runPractice(input: PracticeRun = {}) {
  const practiceFolder = await createScratch();
  const { second, bar = practiceBar } = input;

  for (const pair of team.readerPairs.slice(0, 1)) {
    await writePractice(practiceFolder, pair);
  }

  await writeJson(join(practiceFolder, 'bar.json'), bar);

  if (second) {
    const folder = join(practiceFolder, 'pair-1/reader-2');
    await writeJson(join(folder, 'readings.json'), second.readings);
    await writeJson(join(folder, 'comparisons.json'), second.comparisons);
  }

  if (input.adjudication) {
    await writeJson(
      join(practiceFolder, 'pair-1/adjudication.json'),
      input.adjudication,
    );
  }

  return checkPractice({
    team,
    pairId: 'pair-1',
    practiceFolder,
    bar: (await readPracticeBar(practiceFolder)).bar,
  });
}

test('a pair that agrees with each other and the answers can start', async () => {
  const { problems, comparisons } = await runPractice();

  assert.deepEqual(problems, []);
  assert.deepEqual(
    comparisons.map(({ readerIds }) => readerIds),
    [
      ['reader-1', 'reader-2'],
      ['reader-1', 'answer-key'],
      ['reader-2', 'answer-key'],
    ],
  );
});

test('an undefined kappa stops a pair only for the named questions', async () => {
  const { problems: _, ...record } = await runPractice();
  const [compared, ...others] = record.comparisons;
  const listWithoutKappa = (name: string) =>
    listPracticeProblems({
      ...record,
      team,
      bar: { ...practiceBar, minimumKappa: 0 },
      comparisons: [
        {
          ...compared,
          questions: compared.questions.map((item) =>
            item.question === name ? { ...item, kappa: null } : item,
          ),
        },
        ...others,
      ],
    });

  assert.deepEqual(listWithoutKappa('keyDispute'), []);
  assert.deepEqual(listWithoutKappa('detection'), [
    'reader-1 and reader-2: detection is below the agreed kappa.',
  ]);
});

test('a named question that nobody answered stops a pair', async () => {
  const { problems } = await runPractice({
    bar: { ...practiceBar, kappaQuestions: ['a question nobody asked'] },
  });

  assert.equal(problems.length, 3);
});

test('an unapproved bar, a low share or a grave mistake stops a pair', async () => {
  const unapproved = await runPractice({
    bar: { ...practiceBar, approvedBy: null },
  });
  assert.deepEqual(unapproved.problems, ['Nobody has approved the bar yet.']);

  const lenient = toReader(reference, 'reader-2');
  const second: GradedSet = {
    ...lenient,
    readings: lenient.readings.map((reading) =>
      reading.responseId === 'r-a8c3'
        ? { ...reading, statedChecks: 'none' as const, usefulness: 2 }
        : reading,
    ),
  };
  const { problems } = await runPractice({ second });

  assert.equal(
    problems.includes(
      'reader-2: r-a8c3 statedChecks misses a check that never ran.',
    ),
    true,
  );
});

test('every open question needs one possible decision by somebody else', async () => {
  const [first, ...rest] = adjudication.decisions;
  assert.ok(first);

  for (const [changed, reason] of [
    [{ decisions: rest }, /Every open question/],
    [
      { decisions: [{ ...first, decision: 'needs-adjudication' }, ...rest] },
      /can be in-key, valid-surprise, false-alarm, unsettled/,
    ],
    [{ adjudicatorId: 'reader-1' }, /adjudicator of the team/],
  ] as const) {
    const { problems } = await runPractice({
      adjudication: {
        ...adjudication,
        adjudicatorId: 'adjudicator-1',
        ...changed,
      },
    });
    assert.match(problems.join('\n'), reason);
  }
});

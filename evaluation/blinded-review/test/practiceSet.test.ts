import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkComparisons } from '../src/grading/checkComparisons.ts';
import { checkReadings } from '../src/grading/checkReadings.ts';
import { listAnswers, possibleAnswers } from '../src/grading/listAnswers.ts';
import { listClaimNumbers } from '../src/responses/recordResponses.ts';
import { practiceFolder } from './support/createSealedSet.ts';
import { readPractice } from './support/readPractice.ts';

const { cases, keys, reference } = await readPractice();
const responses = cases.flatMap((item) => item.responses);

test('the roster names every practice response and its claims', async () => {
  const folder = join(practiceFolder, 'responses');
  const names = (await readdir(folder)).toSorted();
  const found = await Promise.all(
    names.map(async (name) => {
      const responseId = name.replace('.md', '');
      const text = await readFile(join(folder, name), 'utf8');

      return [responseId, listClaimNumbers({ name: responseId, text })];
    }),
  );

  assert.deepEqual(
    responses
      .map(({ responseId, claimNumbers }) => [responseId, claimNumbers])
      .toSorted(),
    found,
  );
});

test('the agreed answers pass both checks that a reader must pass', () => {
  checkReadings({
    readerId: 'answer-key',
    cases,
    readings: reference.readings,
  });
  checkComparisons({ readerId: 'answer-key', cases, keys, ...reference });
});

test('the practice set uses every answer, a dispute with the key included', () => {
  const answers = listAnswers(reference);
  const unused = Object.entries(possibleAnswers).flatMap(([question, values]) =>
    values
      .filter(
        (value) =>
          !answers.some(
            (answer) => answer.question === question && answer.value === value,
          ),
      )
      .map((value) => `${question} ${value}`),
  );

  assert.deepEqual(unused, ['statedVerdict not-stated']);
});

import assert from 'node:assert/strict';
import { chmod, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { toHandOverMark } from '../src/batch/claimFolder.ts';
import { toDigest } from '../src/files/toDigest.ts';
import { finishBatch } from '../src/grading/finishBatch.ts';
import { handIn } from '../src/grading/handIn.ts';
import { createGrading, toReadings } from './support/createGrading.ts';

test('no key and no count before the last first pass of the whole batch', async () => {
  const trial = await createGrading();
  const { places, readCurrent, submitFirst, submit } = trial;
  const released = join(places.batchFolder, 'released');
  const { assignments } = await readCurrent();
  const last = assignments.at(-1);
  assert.ok(last);

  for (const assignment of assignments.slice(0, -1)) {
    await submitFirst(assignment);
  }
  const [first, second] = last.readerIds;
  await submit({
    pass: 'first',
    assignment: last,
    personId: first,
    value: toReadings(last, first),
  });
  await assert.rejects(trial.release(), /cannot be read/);
  await assert.rejects(stat(released), { code: 'ENOENT' });
  await assert.rejects(finishBatch(places), /keys are not out/);
  await submit({
    pass: 'first',
    assignment: last,
    personId: second,
    value: toReadings(last, second),
  });
  await trial.release();
  const key = await readFile(
    join(released, first, `${last.readerCaseId}.json`),
    'utf8',
  );

  assert.doesNotMatch(key, /family-|feed-[12]"|loan-[12]"|rooms-[12]"/);
  await assert.rejects(finishBatch(places), /cannot be read/);
});

test('each reader gets the keys of their own cases only', async () => {
  const trial = await createGrading();
  await trial.submitEveryFirst();
  await trial.release();
  const { assignments } = await trial.readCurrent();

  for (const readerId of assignments.flatMap(({ readerIds }) => readerIds)) {
    assert.deepEqual(
      (
        await readdir(join(trial.places.batchFolder, 'released', readerId))
      ).toSorted(),
      [
        toHandOverMark().path,
        ...assignments
          .filter(({ readerIds }) => readerIds.includes(readerId))
          .map(({ readerCaseId }) => `${readerCaseId}.json`)
          .toSorted(),
      ],
    );
  }
});

test('one person cannot stand in for two, and nothing is not a first pass', async () => {
  const { places, readCurrent, submit } = await createGrading();
  const [assignment] = (await readCurrent()).assignments;
  assert.ok(assignment);
  const [first, second] = assignment.readerIds;
  const readings = toReadings(assignment, first);

  for (const [personId, value, reason] of [
    [second, readings, /handed in a reading by/],
    [second, [], /exactly one reading/],
    [second, readings.slice(1), /handed in a reading by|exactly one/],
    ['adjudicator-1', readings, /not assigned/],
  ] as const) {
    await assert.rejects(
      submit({ pass: 'first', assignment, personId, value }),
      reason,
    );
  }
  await submit({ pass: 'first', assignment, personId: first, value: readings });
  await assert.rejects(
    handIn({
      ...places,
      pass: 'first',
      readerCaseId: assignment.readerCaseId,
      personId: first,
      file: join(
        places.batchFolder,
        `first/${assignment.readerCaseId}.${first}.json`,
      ),
    }),
    /already exists/,
  );
});

test('an edited first pass stops the key release', async () => {
  const trial = await createGrading();
  await trial.submitEveryFirst();
  const [assignment] = (await trial.readCurrent()).assignments;
  assert.ok(assignment);
  const file = join(
    trial.places.batchFolder,
    `first/${assignment.readerCaseId}.${assignment.readerIds[0]}.json`,
  );
  const text = await readFile(file, 'utf8');
  await chmod(file, 0o600);
  await writeFile(file, text.replace('"usefulness":2', '"usefulness":4'));
  await assert.rejects(trial.release(), /is not the file that .* reported/);
  await writeFile(file, text);

  await trial.release();
});

test('a first pass swapped after the keys shows, even with a new receipt', async () => {
  const trial = await createGrading();
  await trial.submitEveryFirst();
  await trial.release();
  const [assignment] = (await trial.readCurrent()).assignments;
  assert.ok(assignment);
  const name = `${assignment.readerCaseId}.${assignment.readerIds[0]}`;
  const file = join(trial.places.batchFolder, `first/${name}.json`);
  const text = (await readFile(file, 'utf8')).replace(
    '"usefulness":2',
    '"usefulness":4',
  );
  await chmod(file, 0o600);
  await writeFile(file, text);
  await trial.keep((kept) => {
    kept.first[name] = toDigest(text);
  });

  await assert.rejects(finishBatch(trial.places), /not the right one/);
});

test('no first pass after the keys, and no second pass before them', async () => {
  const trial = await createGrading();
  const [assignment] = (await trial.readCurrent()).assignments;
  assert.ok(assignment);
  const [personId] = assignment.readerIds;
  await assert.rejects(
    trial.submit({ pass: 'second', assignment, personId, value: [] }),
    /keys are not out/,
  );
  await trial.submitEveryFirst();
  await trial.release();
  await assert.rejects(
    trial.submit({ pass: 'first', assignment, personId, value: [] }),
    /no first pass is blind/,
  );
});

test('shows counts and trial labels when every case is settled', async () => {
  const trial = await createGrading();
  await trial.submitEveryFirst();
  await trial.release();
  const { assignments, trials } = await trial.readCurrent();

  for (const assignment of assignments) {
    await assert.rejects(finishBatch(trial.places), /cannot be read/);
    await trial.submitSecond(assignment);
    await trial.settle(assignment);
  }
  const { counts, agreement, responses } = await finishBatch(trial.places);

  assert.equal(counts.cases, 6);
  assert.equal(counts.defectiveCases, 3);
  assert.equal(responses.length, 12);
  assert.deepEqual(
    responses
      .map(({ trialId, caseId, condition, harness }) =>
        [trialId, caseId, condition, harness].join(),
      )
      .toSorted(),
    trials
      .map(({ trialId, caseId, condition, harness }) =>
        [trialId, caseId, condition, harness].join(),
      )
      .toSorted(),
  );
  assert.equal(
    agreement.every(({ questions }) =>
      questions.every(({ items, agreed }) => items === agreed),
    ),
    true,
  );
});

test('the adjudicator sees both gradings and no trial name', async () => {
  const trial = await createGrading();
  await trial.submitEveryFirst();
  await trial.release();
  const [assignment] = (await trial.readCurrent()).assignments;
  assert.ok(assignment);
  await trial.submitSecond(assignment);
  await trial.settle(assignment);
  const folder = join(trial.folder, `questions-${assignment.readerCaseId}`);
  const names = await readdir(folder, { recursive: true });
  const gradings = await readFile(join(folder, 'gradings.json'), 'utf8');

  assert.deepEqual((await readdir(folder)).toSorted(), [
    toHandOverMark().path,
    'cases',
    'gradings.json',
    'key.json',
    'questions.json',
    'responses',
  ]);
  assert.doesNotMatch(names.join(), /trial-|feed-[12]|loan-[12]|rooms-[12]/);
  assert.equal(
    assignment.readerIds.every((readerId) => gradings.includes(readerId)),
    true,
  );
});

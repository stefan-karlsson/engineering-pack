import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { recusePerson, retireFamily } from '../src/batch/changeBatch.ts';
import { checkNextVersion } from '../src/batch/checkBatch.ts';
import { toHandOverMark } from '../src/batch/claimFolder.ts';
import type { Assignment } from '../src/contracts/batchContracts.ts';
import { readTextFiles } from '../src/files/safeFiles.ts';
import { finishBatch } from '../src/grading/finishBatch.ts';
import { handIn } from '../src/grading/handIn.ts';
import { exportReaderPackets } from '../src/responses/exportReaderPackets.ts';
import { createBatch, team } from './support/createBatch.ts';
import { createGrading } from './support/createGrading.ts';

type Trial = Awaited<ReturnType<typeof createBatch>>;

/** Recuses somebody and has the keeper write down the new version. */
async function recuse(trial: Trial, personId: string, familyId: string) {
  const changed = await recusePerson({
    ...trial.places,
    recusal: { personId, familyId, reason: 'Recognised the case.' },
  });
  await trial.keep((kept) => {
    kept.batch.push(changed.batchDigest);
  });

  return changed;
}

function pickFirst(assignments: readonly Assignment[]) {
  const [assignment] = assignments;
  assert.ok(assignment);

  return assignment;
}

test('a reader recusal moves one case and keeps every other name', async () => {
  const trial = await createBatch();
  const before = await trial.readCurrent();
  const old = pickFirst(before.assignments);
  const { revoked } = await recuse(trial, old.readerIds[0], old.familyId);
  const after = await trial.readCurrent();
  const moved = after.assignments.find(({ caseId }) => caseId === old.caseId);
  const counterpart = before.assignments.find(
    ({ caseId, familyId }) =>
      familyId === old.familyId && caseId !== old.caseId,
  );
  assert.ok(moved && counterpart);

  assert.deepEqual(
    after.assignments.filter(({ caseId }) => caseId !== old.caseId),
    before.assignments.filter(({ caseId }) => caseId !== old.caseId),
  );
  assert.equal([old.pairId, counterpart.pairId].includes(moved.pairId), false);
  assert.notEqual(moved.readerCaseId, old.readerCaseId);
  assert.deepEqual(revoked, [
    {
      readerCaseId: old.readerCaseId,
      because: 'reader-recusal',
      from: old.readerIds,
    },
  ]);
  assert.deepEqual(after.replaced, [
    { ...old, replacedInVersion: 2, because: 'reader-recusal' },
  ]);
});

test('an adjudicator recusal is recorded and leaves the readers alone', async () => {
  const trial = await createBatch();
  const before = await trial.readCurrent();
  const old = pickFirst(before.assignments);
  await recuse(trial, old.adjudicatorId, old.familyId);
  const after = await trial.readCurrent();
  const ofFamily = after.assignments.filter(
    ({ familyId }) => familyId === old.familyId,
  );

  assert.equal(
    ofFamily.some(({ adjudicatorId }) => adjudicatorId === old.adjudicatorId),
    false,
  );
  assert.deepEqual(
    ofFamily.map(({ readerCaseId }) => readerCaseId),
    before.assignments
      .filter(({ familyId }) => familyId === old.familyId)
      .map(({ readerCaseId }) => readerCaseId),
  );
  assert.deepEqual(
    after.replaced.map(({ adjudicatorId, because }) => [
      adjudicatorId,
      because,
    ]),
    [
      [old.adjudicatorId, 'adjudicator-recusal'],
      [old.adjudicatorId, 'adjudicator-recusal'],
    ],
  );
  await assert.rejects(
    recuse(trial, pickFirst(ofFamily).adjudicatorId, old.familyId),
    /retire the family/,
    'the first adjudicator cannot come back',
  );
});

test('stops when nobody is left who has not seen the family', async () => {
  const trial = await createBatch();
  const old = pickFirst((await trial.readCurrent()).assignments);
  await recuse(trial, old.readerIds[0], old.familyId);
  const cover = (await trial.readCurrent()).assignments.find(
    ({ caseId }) => caseId === old.caseId,
  );
  assert.ok(cover);

  await assert.rejects(
    recuse(trial, cover.readerIds[0], old.familyId),
    /Nobody is left/,
  );
  assert.equal((await trial.readCurrent()).version, 2);
  await assert.rejects(
    recuse(trial, 'runner-1', old.familyId),
    /not a reader or an adjudicator/,
  );
});

test('finished work survives a recusal, and only the new pair gets files', async () => {
  const trial = await createGrading();
  const { folder, places, readCurrent, submitFirst } = trial;
  const { assignments } = await readCurrent();
  const old = pickFirst(assignments);
  const untouched = assignments.filter(
    ({ familyId }) => familyId !== old.familyId,
  );
  await submitFirst(old);

  for (const assignment of untouched) {
    await submitFirst(assignment);
  }

  await recuse(trial, old.readerIds[0], old.familyId);
  const outFolder = join(folder, 'readers-2');
  const exported = await exportReaderPackets({
    ...places,
    outFolder,
    newSince: 1,
  });
  const current = (await readCurrent()).assignments;
  const moved = current.find(({ caseId }) => caseId === old.caseId);
  assert.ok(moved);

  assert.equal(exported.cases, 1);
  assert.deepEqual((await readdir(outFolder)).toSorted(), [
    toHandOverMark().path,
    ...moved.readerIds,
  ]);
  await assert.rejects(
    handIn({
      ...places,
      pass: 'first',
      readerCaseId: old.readerCaseId,
      personId: old.readerIds[0],
      file: places.planFile,
    }),
    /no longer, in the batch/,
  );
  await assert.rejects(trial.release(), /cannot be read/);

  for (const assignment of current) {
    if (!untouched.some(({ caseId }) => caseId === assignment.caseId)) {
      await submitFirst(assignment);
    }
  }
  const { folder: released } = await trial.release();
  const keys = (await readTextFiles(released)).filter(({ path }) =>
    path.endsWith('.json'),
  );
  assert.equal(keys.length, 12);
});

test('after the key release a judge can change and a reader cannot', async () => {
  const trial = await createGrading();
  await trial.submitEveryFirst();
  await trial.release();
  const before = (await trial.readCurrent()).assignments;
  const [old] = before;
  assert.ok(old);
  await assert.rejects(
    recuse(trial, old.readerIds[0], old.familyId),
    /retire the family/,
  );

  for (const assignment of before) {
    await trial.submitSecond(assignment);
    await trial.settle(assignment);
  }
  await recuse(trial, old.adjudicatorId, old.familyId);
  await assert.rejects(finishBatch(trial.places), /cannot be read/);
  const affected = (await trial.readCurrent()).assignments.filter(
    ({ familyId }) => familyId === old.familyId,
  );
  await assert.rejects(trial.settle(pickFirst(before)), /already exists/);
  await submitDecisions(trial, affected);

  assert.equal((await finishBatch(trial.places)).recusals, 1);
});

/** These invented readers agree on everything, so nothing is open. */
async function submitDecisions(
  trial: Awaited<ReturnType<typeof createGrading>>,
  assignments: readonly Assignment[],
) {
  for (const assignment of assignments) {
    const { adjudicatorId } = assignment;
    await trial.submit({
      pass: 'adjudication',
      assignment,
      personId: adjudicatorId,
      value: { adjudicatorId, decisions: [] },
    });
  }
}

test('a retired family leaves the counts and stays in the record', async () => {
  const trial = await createGrading();
  await trial.submitEveryFirst();
  await trial.release();
  const { batchDigest } = await retireFamily({
    ...trial.places,
    familyId: 'family-2',
    reason: 'A reader knew the author, and the keys were out.',
  });
  await trial.keep((kept) => {
    kept.batch.push(batchDigest);
  });

  for (const assignment of (await trial.readCurrent()).assignments) {
    await trial.submitSecond(assignment);
    await trial.settle(assignment);
  }
  const { counts, retired, responses } = await finishBatch(trial.places);

  assert.deepEqual(
    [counts.retiredFamilies, counts.families, counts.cases],
    [1, 2, 4],
  );
  assert.equal(counts.familiesByLanguage.csharp, 0);
  assert.equal(retired[0]?.familyId, 'family-2');
  assert.equal(responses.length, 8);
});

test('a new version cannot change the plan, the team or the history', async () => {
  const trial = await createBatch();
  const previous = await trial.readCurrent();
  const old = pickFirst(previous.assignments);
  await recuse(trial, old.readerIds[0], old.familyId);
  const next = await trial.readCurrent();
  const [firstTrial, ...trials] = next.trials;
  assert.ok(firstTrial);
  checkNextVersion({ previous, next });

  for (const changed of [
    { ...next, version: 3 },
    { ...next, replaced: [] },
    { ...next, trials: [{ ...firstTrial, harness: 'claude-code' }, ...trials] },
    { ...next, team: { ...team, adjudicatorIds: ['adjudicator-1'] } },
    { ...next, practice: [] },
    { ...next, practicePlace: '/elsewhere' },
  ]) {
    assert.throws(
      () => checkNextVersion({ previous, next: changed }),
      /something that was frozen/,
    );
  }
  assert.throws(
    () =>
      checkNextVersion({
        previous: next,
        next: { ...next, version: 3, laterRecusals: [] },
      }),
    /something that was frozen/,
  );
});

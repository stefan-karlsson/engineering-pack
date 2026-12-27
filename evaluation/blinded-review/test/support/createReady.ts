import assert from 'node:assert/strict';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { exportOpenQuestions } from '../../src/grading/exportOpenQuestions.ts';
import { finishBatch } from '../../src/grading/finishBatch.ts';
import { createGrading } from './createGrading.ts';

/** A trial with every first pass, and the first case of it. */
async function createReady() {
  const trial = await createGrading();
  await trial.submitEveryFirst();
  const [assignment] = (await trial.readCurrent()).assignments;
  assert.ok(assignment);
  const { batchFolder } = trial.places;

  return {
    ...trial,
    assignment,
    batchFolder,
    recordFile: join(batchFolder, 'release.json'),
    released: join(batchFolder, 'released'),
    recusal: {
      personId: assignment.readerIds[0],
      familyId: assignment.familyId,
      reason: 'Recognised the case.',
    },
  };
}

type Ready = Awaited<ReturnType<typeof createReady>>;

/** Nothing that needs a key works, by any command. */
async function checkNothingIsOut(trial: Ready, reason: RegExp) {
  const { assignment, folder, places, submit } = trial;
  const { readerCaseId, readerIds, adjudicatorId } = assignment;
  const outFolder = join(folder, 'too-early');
  const steps = {
    second: () =>
      submit({
        pass: 'second',
        assignment,
        personId: readerIds[0],
        value: [],
      }),
    adjudication: () =>
      submit({
        pass: 'adjudication',
        assignment,
        personId: adjudicatorId,
        value: { adjudicatorId, decisions: [] },
      }),
    questions: () =>
      exportOpenQuestions({ ...places, readerCaseId, outFolder }),
    finish: () => finishBatch(places),
  };

  for (const [name, step] of Object.entries(steps)) {
    await assert.rejects(step, reason, name);
  }
  await assert.rejects(stat(outFolder), { code: 'ENOENT' });
}

/** The keeper has the record and the next command is `release-keys`. */
async function createPrepared() {
  const trial = await createReady();
  const releaseDigest = await trial.prepare();

  return { ...trial, releaseDigest };
}

export type { Ready };
export { checkNothingIsOut, createPrepared, createReady };

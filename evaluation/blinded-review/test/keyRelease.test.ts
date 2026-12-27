import assert from 'node:assert/strict';
import {
  chmod,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { recusePerson, retireFamily } from '../src/batch/changeBatch.ts';
import { readTextFiles } from '../src/files/safeFiles.ts';
import { toDigest } from '../src/files/toDigest.ts';
import { prepareRelease, releaseKeys } from '../src/grading/keyRelease.ts';
import { exportReaderPackets } from '../src/responses/exportReaderPackets.ts';
import { toReadings } from './support/createGrading.ts';
import {
  checkNothingIsOut,
  createPrepared,
  createReady,
} from './support/createReady.ts';

test('no key goes out before the keeper has the record of the release', async () => {
  const trial = await createReady();
  const { batchFolder, places } = trial;
  await assert.rejects(releaseKeys(places), /Prepare the release first/);
  const { releaseDigest } = await prepareRelease(places);

  assert.deepEqual(await prepareRelease(places), { releaseDigest });
  await assert.rejects(releaseKeys(places), /no receipt of this release/);
  assert.equal(
    (await readdir(batchFolder)).some((name) => name.startsWith('released')),
    false,
  );
  await checkNothingIsOut(trial, /keys are not out/);
});

test('the record names every reader, case, first pass and key', async () => {
  const trial = await createPrepared();
  await releaseKeys(trial.places);
  const { handOuts } = JSON.parse(await readFile(trial.recordFile, 'utf8'));
  const { assignments } = await trial.readCurrent();
  const kept = JSON.parse(await readFile(trial.places.keptFile, 'utf8'));
  const files = await readTextFiles(trial.released);

  assert.deepEqual(
    handOuts,
    assignments.flatMap(({ readerCaseId, readerIds }) =>
      readerIds.map((readerId) => ({
        readerId,
        readerCaseId,
        firstPassDigest: kept.first[`${readerCaseId}.${readerId}`],
        keyDigest: toDigest(
          files.find(({ path }) => path === `${readerId}/${readerCaseId}.json`)
            ?.text ?? '',
        ),
      })),
    ),
  );
  assert.equal(files.filter(({ path }) => path.endsWith('.json')).length, 12);
});

test('a partial or invented record opens nothing, even with a receipt', async () => {
  const trial = await createPrepared();
  await releaseKeys(trial.places);
  const text = await readFile(trial.recordFile, 'utf8');
  const { batchDigest, handOuts } = JSON.parse(text);
  await chmod(trial.recordFile, 0o600);

  for (const changed of [
    { batchDigest, handOuts: handOuts.slice(0, 2) },
    { batchDigest, handOuts: [] },
    { batchDigest, handOuts: [...handOuts, handOuts[0]] },
    {
      batchDigest,
      handOuts: handOuts.with(0, {
        ...handOuts[0],
        firstPassDigest: toDigest('another first pass'),
      }),
    },
  ]) {
    const forged = `${JSON.stringify(changed, null, 2)}\n`;
    await writeFile(trial.recordFile, forged);
    await checkNothingIsOut(trial, /not the right one/);
    await trial.keep((kept) => {
      kept.release = toDigest(forged);
    });
    await checkNothingIsOut(trial, /not the right one/);
    await trial.keep((kept) => {
      kept.release = trial.releaseDigest;
    });
  }
  await writeFile(trial.recordFile, text);
  await trial.submitSecond(trial.assignment);
});

test('a removed record cannot start another release', async () => {
  const trial = await createPrepared();
  await releaseKeys(trial.places);
  const { places, recusal, recordFile, assignment } = trial;
  await rename(recordFile, `${recordFile}.away`);
  const steps = [
    () => prepareRelease(places),
    () => releaseKeys(places),
    () => recusePerson({ ...places, recusal }),
    () => retireFamily({ ...places, ...recusal }),
    () =>
      trial.submit({
        pass: 'first',
        assignment,
        personId: assignment.readerIds[0],
        value: toReadings(assignment, assignment.readerIds[0]),
      }),
  ];

  for (const step of steps) {
    await assert.rejects(step, /key release is gone/);
  }
  await trial.keep((kept) => {
    kept.release = undefined;
  });

  for (const step of steps) {
    await assert.rejects(step, /key release is gone/, 'the keys still show');
  }
});

test('a record that the keeper has cannot be dropped before the keys go out', async () => {
  const trial = await createPrepared();
  const { places, recusal, recordFile } = trial;
  await rm(recordFile);

  await assert.rejects(recusePerson({ ...places, recusal }), /release is gone/);
  await assert.rejects(prepareRelease(places), /release is gone/);
});

test('a missing receipt of a first pass or of the release opens nothing', async () => {
  const trial = await createPrepared();
  await releaseKeys(trial.places);
  const { readerCaseId, readerIds } = trial.assignment;
  const name = `${readerCaseId}.${readerIds[1]}`;
  let receipt = '';
  await trial.keep((kept) => {
    receipt = kept.first[name] ?? '';
    delete kept.first[name];
  });
  await checkNothingIsOut(trial, /is not the file that .* reported/);
  await trial.keep((kept) => {
    kept.first[name] = receipt;
    kept.release = undefined;
  });

  await checkNothingIsOut(trial, /keys are not out/);
});

test('keys that were changed, added or taken away stop every later step', async () => {
  const trial = await createPrepared();
  await releaseKeys(trial.places);
  const file = (await readTextFiles(trial.released)).find(({ path: name }) =>
    name.endsWith('.json'),
  );
  const path = join(trial.released, file?.path ?? '');
  const text = await readFile(path, 'utf8');

  for (const change of [
    () => writeFile(path, text.replace('defects', 'Defects')),
    () => writeFile(join(trial.released, 'extra.json'), '{}'),
    () => rm(path),
  ]) {
    await change();
    await checkNothingIsOut(trial, /does not hold the recorded release/);
    await assert.rejects(releaseKeys(trial.places), /recorded release/);
    await rm(join(trial.released, 'extra.json'), { force: true });
    await writeFile(path, text);
  }
  await trial.submitSecond(trial.assignment);
});

test('readers get no new files by an old name after the keys are out', async () => {
  const trial = await createPrepared();
  await releaseKeys(trial.places);
  const outFolder = join(trial.folder, 'readers-again');
  await exportReaderPackets({ ...trial.places, outFolder });

  assert.doesNotMatch(
    (await readTextFiles(outFolder)).map(({ text }) => text).join('\n'),
    /expectedVerdict/,
  );
});

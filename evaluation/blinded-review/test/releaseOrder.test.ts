import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  recusePerson,
  toRecusedBatch,
  toRetiredBatch,
} from '../src/batch/changeBatch.ts';
import { writeVersion } from '../src/batch/readBatch.ts';
import { readTextFiles } from '../src/files/safeFiles.ts';
import { finishBatch } from '../src/grading/finishBatch.ts';
import { prepareRelease, releaseKeys } from '../src/grading/keyRelease.ts';
import {
  createPrepared,
  createReady,
  type Ready,
} from './support/createReady.ts';
import { hookFiles } from './support/hookFiles.ts';

test('nobody can be recused while the keys go out', async () => {
  const trial = await createPrepared();
  const { places, recusal } = trial;
  const attempts: string[] = [];

  {
    using _ = hookFiles({
      name: 'rename',
      before: async (target) => {
        if (target.endsWith('/released')) {
          await recusePerson({ ...places, recusal }).catch((error) =>
            attempts.push(error.message),
          );
          const recusalFile = join(trial.folder, 'recusal.json');
          await writeFile(recusalFile, JSON.stringify(recusal));
          attempts.push(
            runCommand(trial, ['recuse', '--recusal', recusalFile]),
          );
        }
      },
    });
    await releaseKeys(places);
  }

  assert.equal(attempts.length, 2);
  assert.match(attempts[0] ?? '', /Another command is using this batch/);
  assert.match(attempts[1] ?? '', /Another command is using this batch/);
  assert.equal((await trial.readCurrent()).version, 1);
  await assert.rejects(recusePerson({ ...places, recusal }), /retire the fam/);
});

function runCommand({ places }: Ready, args: readonly string[]) {
  const { status, stderr } = spawnSync(
    process.execPath,
    [
      join(import.meta.dirname, '../src/main.ts'),
      ...args,
      ...['--cases', places.casesFolder, '--keys', places.keysFolder],
      ...['--batch', places.batchFolder, '--kept', places.keptFile],
    ],
    { encoding: 'utf8' },
  );
  assert.equal(status, 1);

  return stderr;
}

test('no release can begin while somebody is recused, nor for the old readers', async () => {
  const trial = await createReady();
  const { places, recusal, assignment } = trial;
  const attempts: string[] = [];
  let batchDigest = '';

  {
    using _ = hookFiles({
      name: 'rename',
      before: async (target) => {
        if (target.endsWith('/2.json')) {
          await prepareRelease(places).catch((error) =>
            attempts.push(error.message),
          );
        }
      },
    });
    ({ batchDigest } = await recusePerson({ ...places, recusal }));
  }
  assert.match(attempts.join(), /Another command is using this batch/);
  await assert.rejects(prepareRelease(places), /receipts of 1 versions/);
  await trial.keep((kept) => {
    kept.batch.push(batchDigest);
  });
  await assert.rejects(prepareRelease(places), /cannot be read/);
  const moved = (await trial.readCurrent()).assignments.find(
    ({ caseId }) => caseId === assignment.caseId,
  );
  assert.ok(moved);
  await trial.submitFirst(moved);
  await trial.release();

  assert.deepEqual(
    (await readTextFiles(trial.released)).filter(({ path }) =>
      path.includes(assignment.readerCaseId),
    ),
    [],
  );
});

test('a recusal written past the commands stops the release and all that follows', async () => {
  for (const isReleased of [false, true]) {
    const trial = await createPrepared();

    if (isReleased) {
      await releaseKeys(trial.places);
    }

    const { batchDigest } = await writeVersion({
      batchFolder: trial.batchFolder,
      batch: toRecusedBatch({
        batch: await trial.readCurrent(),
        recusal: trial.recusal,
        areKeysOut: false,
      }),
    });
    await trial.keep((kept) => {
      kept.batch.push(batchDigest);
    });

    await assert.rejects(releaseKeys(trial.places), /not the right one/);
    await assert.rejects(finishBatch(trial.places), /not the right one/);
  }
});

test('a release that is not out yet belongs to the current version only', async () => {
  const trial = await createPrepared();
  const batch = await trial.readCurrent();
  const { familyId, reason } = trial.recusal;
  const { batchDigest } = await writeVersion({
    batchFolder: trial.batchFolder,
    batch: toRetiredBatch({ batch, familyId, reason }),
  });
  await trial.keep((kept) => {
    kept.batch.push(batchDigest);
  });

  await assert.rejects(releaseKeys(trial.places), /older version/);
  await assert.rejects(stat(trial.released), { code: 'ENOENT' });
});

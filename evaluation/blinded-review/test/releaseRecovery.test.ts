import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { recusePerson, retireFamily } from '../src/batch/changeBatch.ts';
import { readTextFiles } from '../src/files/safeFiles.ts';
import { releaseKeys } from '../src/grading/keyRelease.ts';
import { checkNothingIsOut, createPrepared } from './support/createReady.ts';
import { hookFiles } from './support/hookFiles.ts';

for (const [name, code, isHit] of [
  ['mkdir', 'EACCES', (target: string) => target.endsWith('.partial')],
  ['writeFile', 'ENOSPC', isSecondCall()],
  ['rename', 'EIO', (target: string) => target.endsWith('/released')],
] as const) {
  test(`a release that fails on ${name} shows nothing and can run again`, async () => {
    const trial = await createPrepared();

    {
      using _ = hookFiles({
        name,
        before: (target) => {
          if (isHit(target)) {
            throw Object.assign(new Error(code), { code });
          }
        },
      });
      await assert.rejects(releaseKeys(trial.places), { code });
    }
    await assert.rejects(stat(trial.released), { code: 'ENOENT' });
    await checkNothingIsOut(trial, /keys are not out/);
    await assert.rejects(
      recusePerson({ ...trial.places, recusal: trial.recusal }),
      /on its/,
    );
    const { releaseDigest } = await releaseKeys(trial.places);

    assert.equal(releaseDigest, trial.releaseDigest);
    await trial.submitSecond(trial.assignment);
  });
}

function isSecondCall() {
  let calls = 0;

  return () => {
    calls += 1;

    return calls === 2;
  };
}

for (const moment of ['before', 'after'] as const) {
  test(`a release that is killed ${moment} the rename ends as the same release`, async () => {
    const trial = await createPrepared();
    const { status, signal, stderr } = spawnSync(
      process.execPath,
      [
        join(import.meta.dirname, 'support/killStep.ts'),
        'release',
        JSON.stringify(trial.places),
        moment,
      ],
      { encoding: 'utf8' },
    );
    assert.deepEqual([status, signal], [null, 'SIGKILL'], stderr);
    const isOut = moment === 'after';
    const names = await readdir(trial.batchFolder);
    assert.equal(names.includes('released'), isOut);
    assert.equal(names.includes('released.partial'), !isOut);

    if (!isOut) {
      await checkNothingIsOut(trial, /keys are not out/);
      await assert.rejects(
        retireFamily({ ...trial.places, ...trial.recusal }),
        /on its way/,
      );
    }
    const { releaseDigest, folder } = await releaseKeys(trial.places);
    const files = await readTextFiles(folder);
    const other = await stat(folder);
    await releaseKeys(trial.places);

    assert.equal(releaseDigest, trial.releaseDigest);
    assert.equal(files.filter(({ path }) => path.endsWith('.json')).length, 12);
    assert.equal(
      (await stat(folder)).ino,
      other.ino,
      'nothing is written twice',
    );
    assert.equal(
      (await readdir(trial.batchFolder)).includes('released.partial'),
      false,
    );
  });
}

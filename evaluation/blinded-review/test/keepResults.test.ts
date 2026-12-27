import assert from 'node:assert/strict';
import {
  chmod,
  cp,
  link,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { retireFamily } from '../src/batch/changeBatch.ts';
import { saveResults } from '../src/grading/finishBatch.ts';
import { createSettled, listState } from './support/createSettled.ts';

const resultsName = 'private/results-1.json';

test('a private folder that holds anything else is refused as it is', async () => {
  const trial = await createSettled();
  const { folder, places, readers } = trial;
  const [assignment] = (await trial.readCurrent()).assignments;
  assert.ok(assignment);
  const { readerCaseId, pairId, readerIds } = assignment;
  const [readerId] = readerIds;
  const own = join(places.batchFolder, 'private');
  const copy = (from: string) => () =>
    cp(join(folder, from), own, { recursive: true });
  const fill = (work: (file: string) => Promise<unknown>) => async () => {
    await mkdir(own);
    await work(join(folder, 'batch', resultsName));
  };
  await writeFile(join(folder, 'other.json'), '{}');

  for (const [holds, prepare, reason] of [
    ['a collection', copy('readers'), /is only for the results/],
    ['a packet', copy(`readers/${readerId}`), /is only for the results/],
    ['the inputs', copy('runner'), /is only for the results/],
    ['the keys', copy(`batch/released/${readerId}`), /is only for the results/],
    ['questions', copy(`questions-${readerCaseId}`), /is only for the results/],
    [
      'practice files without a mark',
      copy(`practice/${pairId}/${readerId}`),
      /is only for the results/,
    ],
    [
      'results of a later version',
      fill(() => writeFile(join(own, 'results-2.json'), '{}')),
      /is only for the results/,
    ],
    [
      'results without a version',
      fill(() => writeFile(join(own, 'results-01.json'), '{}')),
      /is only for the results/,
    ],
    ['a folder', fill((file) => mkdir(file)), /is not a regular file/],
    [
      'a link',
      fill((file) => symlink(join(folder, 'other.json'), file)),
      /is a link/,
    ],
    [
      'a file with a second name',
      fill((file) => link(join(folder, 'other.json'), file)),
      /is linked/,
    ],
    ['other text', fill((file) => writeFile(file, '{}')), /not what this/],
  ] as const) {
    await prepare();
    await chmod(own, 0o755);
    const before = await listState(folder);

    await assert.rejects(saveResults(places), reason, holds);
    assert.deepEqual(await listState(folder), before, holds);
    await rm(own, { recursive: true });
  }
  assert.ok((await readdir(readers)).includes(readerId));
  await saveResults(places);
});

test('a batch that is marked as a hand-over gives no results', async () => {
  const { places, readers } = await createSettled();
  const name = 'BLINDED-REVIEW-HAND-OVER.txt';
  await cp(join(readers, name), join(places.batchFolder, name));

  await assert.rejects(saveResults(places), /which is handed over/);
  await assert.rejects(stat(join(places.batchFolder, 'private')), {
    code: 'ENOENT',
  });
});

test('finish closes results that others could read, old ones included', async () => {
  const { places, keep, families } = await createSettled();
  const own = join(places.batchFolder, 'private');
  await saveResults(places);
  const { batchDigest } = await retireFamily({
    ...places,
    familyId: families[0]?.familyId ?? '',
    reason: 'It leaked.',
  });
  await keep((kept) => {
    kept.batch.push(batchDigest);
  });
  await saveResults(places);
  const names = ['results-1.json', 'results-2.json'];
  const texts = await Promise.all(
    names.map((name) => readFile(join(own, name), 'utf8')),
  );
  await chmod(own, 0o755);
  await Promise.all(names.map((name) => chmod(join(own, name), 0o644)));

  await saveResults(places);
  assert.equal((await stat(own)).mode & 0o777, 0o700);

  for (const [index, name] of names.entries()) {
    assert.equal((await stat(join(own, name))).mode & 0o777, 0o400);
    assert.equal(await readFile(join(own, name), 'utf8'), texts[index]);
  }

  // The words of an earlier version are not checked, only that it is text.
  const [old = ''] = names.map((name) => join(own, name));
  await chmod(old, 0o600);
  await writeFile(old, 'Other words.');
  await saveResults(places);
  assert.equal(await readFile(old, 'utf8'), 'Other words.');
  await chmod(old, 0o600);
  await writeFile(old, Buffer.from([0xff]));
  await assert.rejects(saveResults(places), /is not UTF-8 text/);
  assert.equal((await stat(old)).mode & 0o777, 0o600);
});

test('a lost record of the practice folder stops finish everywhere', async () => {
  const { folder, places } = await createSettled();
  const record = join(places.batchFolder, 'places/1.txt');
  const aside = join(folder, 'record.txt');
  const inside = join(places.practiceFolder, 'pair-1/reader-1/batch');
  await rename(record, aside);

  await assert.rejects(saveResults(places), /has lost a record/);
  await rename(places.batchFolder, inside);
  await assert.rejects(
    saveResults({ ...places, batchFolder: inside }),
    /has lost a record/,
  );
  await writeFile(join(inside, 'places/1.txt'), join(folder, 'elsewhere'));
  await assert.rejects(
    saveResults({ ...places, batchFolder: inside }),
    /must be the practice folder of the freeze/,
  );
  await assert.rejects(stat(join(inside, 'private')), { code: 'ENOENT' });
  await rename(inside, places.batchFolder);
  await rename(aside, record);

  await saveResults(places);
});

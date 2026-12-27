import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmod,
  cp,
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
import {
  createSettled,
  listState,
  runFinish,
} from './support/createSettled.ts';

const resultsName = 'private/results-1.json';

test('private results stay in the batch, and no other place can be chosen', async () => {
  const trial = await createSettled();
  const { folder, places, readers } = trial;
  const { batchFolder } = places;
  const [assignment] = (await trial.readCurrent()).assignments;
  assert.ok(assignment);
  const [readerId] = assignment.readerIds;
  await mkdir(join(folder, 'ordinary'));
  await cp(readers, join(folder, 'copy'), { recursive: true });
  const before = await listState(folder);

  for (const outFolder of [
    'ordinary/results',
    'readers/results',
    `readers/${readerId}/results`,
    'copy/results',
    `practice/${assignment.pairId}/${readerId}/results`,
    'batch/released/results',
  ]) {
    const { status, stdout, stderr } = runFinish(
      places,
      ...['--out', join(folder, outFolder)],
    );

    assert.deepEqual([status, stdout], [1, ''], outFolder);
    assert.match(stderr, /finish takes no --out/);
  }
  assert.deepEqual(await listState(folder), before);

  const { status, stdout } = runFinish(places);
  assert.equal(status, 0);
  assert.deepEqual(Object.keys(JSON.parse(stdout)), ['seal', 'counts']);
  assert.doesNotMatch(stdout, /reader-|trial-|pair-|family-|feed-|stock/);
  assert.deepEqual(
    (await listState(folder)).filter(
      ([name]) => !`${name}`.includes('private'),
    ),
    before,
  );
  const file = join(batchFolder, resultsName);
  assert.match(await readFile(file, 'utf8'), /reader-1/);
  assert.equal((await stat(file)).mode & 0o777, 0o400);
  assert.equal((await stat(join(batchFolder, 'private'))).mode & 0o777, 0o700);
  assert.equal((await stat(batchFolder)).mode & 0o777, 0o700);
});

for (const moment of ['before', 'after'] as const) {
  test(`a finish that is killed ${moment} the rename ends with the same results`, async () => {
    const { places } = await createSettled();
    const file = join(places.batchFolder, resultsName);
    const { signal, stderr } = spawnSync(
      process.execPath,
      [
        join(import.meta.dirname, 'support/killStep.ts'),
        ...['finish', JSON.stringify(places), moment],
      ],
      { encoding: 'utf8' },
    );
    assert.equal(signal, 'SIGKILL', stderr);
    assert.deepEqual(
      await readdir(join(places.batchFolder, 'private')),
      moment === 'after' ? ['results-1.json'] : [],
    );

    const first = await saveResults(places);
    const text = await readFile(file, 'utf8');
    const { mtimeMs } = await stat(file);

    assert.deepEqual(await saveResults(places), first);
    assert.equal(await readFile(file, 'utf8'), text);
    assert.equal((await stat(file)).mtimeMs, mtimeMs);
    assert.equal(
      (await readdir(places.batchFolder)).includes('file.partial'),
      false,
    );
  });
}

test('changed results are refused, and a retired family gives a new file', async () => {
  const { places, keep, families } = await createSettled();
  const file = join(places.batchFolder, resultsName);
  await saveResults(places);
  const text = await readFile(file, 'utf8');
  await chmod(file, 0o600);
  await writeFile(file, text.replace('reader-1', 'reader-9'));
  await assert.rejects(saveResults(places), /not what this batch gives/);
  await rm(file);
  await saveResults(places);
  assert.equal(await readFile(file, 'utf8'), text);

  const { batchDigest } = await retireFamily({
    ...places,
    familyId: families[0]?.familyId ?? '',
    reason: 'It leaked.',
  });
  await keep((kept) => {
    kept.batch.push(batchDigest);
  });
  const { counts } = await saveResults(places);

  assert.equal(counts.retiredFamilies, 1);
  assert.equal(await readFile(file, 'utf8'), text);
  assert.deepEqual(
    (await readdir(join(places.batchFolder, 'private'))).toSorted(),
    ['results-1.json', 'results-2.json'],
  );
});

test('a linked private folder is refused, and an open one is closed', async () => {
  const { folder, places, readers } = await createSettled();
  const own = join(places.batchFolder, 'private');
  await symlink(readers, own);
  const before = await listState(readers);
  await assert.rejects(saveResults(places), /is a link/);
  assert.deepEqual(await listState(readers), before);
  await rm(own);
  await symlink(join(folder, 'missing'), own);
  await assert.rejects(saveResults(places));
  await rm(own);
  await mkdir(own);
  await chmod(own, 0o755);

  await saveResults(places);
  assert.equal((await stat(own)).mode & 0o777, 0o700);
});

test('a batch that was moved into a hand-over gives no results there', async () => {
  const { folder, places, readers } = await createSettled();
  const [packet = ''] = (await readdir(readers)).filter((name) =>
    name.startsWith('reader-'),
  );
  await cp(readers, join(folder, 'copied'), { recursive: true });
  await cp(join(readers, packet), join(folder, 'closed'), { recursive: true });
  await rename(readers, join(folder, 'moved'));
  await mkdir(join(folder, 'ordinary/inputs'), { recursive: true });
  await writeFile(join(folder, 'ordinary/index.json'), '{}');
  await chmod(join(folder, 'closed'), 0o300);
  const moveTo = async (holder: string) => {
    const batchFolder = join(folder, holder, 'batch');
    await rename(places.batchFolder, batchFolder);

    return {
      place: { ...places, batchFolder },
      [Symbol.asyncDispose]: () => rename(batchFolder, places.batchFolder),
    };
  };

  for (const [holder, reason] of [
    ['copied', /which is handed over/],
    ['moved', /which is handed over/],
    [`moved/${packet}`, /which is handed over/],
    ['closed', /which is handed over/],
    ['practice/pair-1/reader-1', /must be outside/],
  ] as const) {
    await using moved = await moveTo(holder);
    const { status, stdout, stderr } = runFinish(moved.place);

    assert.deepEqual([status, stdout], [1, ''], holder);
    assert.match(stderr, reason, holder);
    await assert.rejects(stat(join(moved.place.batchFolder, 'private')), {
      code: 'ENOENT',
    });
  }
  await chmod(join(folder, 'closed'), 0o700);
  await using moved = await moveTo('ordinary');

  assert.equal(runFinish(moved.place).status, 0);
});

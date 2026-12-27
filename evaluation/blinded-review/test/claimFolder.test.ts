import assert from 'node:assert/strict';
import {
  chmod,
  cp,
  mkdir,
  readdir,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { claimFolder, toHandOverMark } from '../src/batch/claimFolder.ts';
import { freezeBatch } from '../src/batch/freezeBatch.ts';
import { exportOpenQuestions } from '../src/grading/exportOpenQuestions.ts';
import { exportReaderPackets } from '../src/responses/exportReaderPackets.ts';
import { createPlan } from './support/createBatch.ts';
import { createGrading } from './support/createGrading.ts';
import { createSettled, listState } from './support/createSettled.ts';
import { hookFiles } from './support/hookFiles.ts';

/** Copies one of each kind of hand-over, and moves a whole collection. */
async function createCopies() {
  const trial = await createSettled();
  const { folder, places, readers } = trial;
  const [assignment] = (await trial.readCurrent()).assignments;
  assert.ok(assignment);
  const { readerCaseId, pairId, readerIds } = assignment;
  const [readerId] = readerIds;
  const packet = join(readers, readerId);
  const released = join(places.batchFolder, 'released');

  for (const [from, to] of [
    [packet, 'elsewhere/packet'],
    [packet, 'elsewhere/unlisted'],
    [readers, 'elsewhere/collection'],
    [readers, 'elsewhere/moving'],
    [released, 'elsewhere/keys'],
    [join(released, readerId), 'elsewhere/own-keys'],
    [join(folder, `questions-${readerCaseId}`), 'elsewhere/questions'],
    [places.runnerFolder, 'elsewhere/runner'],
  ] as const) {
    await cp(from, join(folder, to), { recursive: true });
  }
  await rename(join(folder, 'elsewhere/moving'), join(folder, 'moved'));
  await symlink(packet, join(folder, 'linked'));
  await symlink(join(folder, 'missing'), join(folder, 'dangling'));
  await chmod(join(folder, 'elsewhere/unlisted'), 0o300);

  return { ...trial, readerCaseId, pairId, readerId };
}

test('no hand-over goes into another one, and nothing is written', async () => {
  const { folder, places, readerCaseId, pairId, readerId } =
    await createCopies();
  const unlisted = join(folder, 'elsewhere/unlisted');
  await chmod(unlisted, 0o700);
  const before = await listState(folder);

  for (const [place, reason] of [
    ['readers/new', /must be outside/],
    [`readers/${readerId}/new`, /must be outside/],
    [`readers/${readerId}/cases/new`, /must be outside/],
    [`runner/../readers/${readerId}/new`, /must be outside/],
    [`readers/${readerId}`, /already exists/],
    ['linked/new', /must be outside/],
    ['dangling', /already exists/],
    ['runner/new', /must be outside/],
    [`questions-${readerCaseId}/new`, /must be outside/],
    ['practice/new', /must be outside/],
    [`practice/${pairId}/${readerId}/new`, /must be outside/],
    ['batch/new', /must be outside/],
    ['batch/private', /must be outside/],
    [`batch/released/${readerId}/new`, /must be outside/],
    ['moved/new', /which is handed over/],
    [`moved/${readerId}/new`, /which is handed over/],
    ['elsewhere/packet/new', /which is handed over/],
    ['elsewhere/packet/cases/new', /which is handed over/],
    ['elsewhere/unlisted/new', /which is handed over/],
    ['elsewhere/collection/new', /which is handed over/],
    ['elsewhere/keys/new', /which is handed over/],
    ['elsewhere/own-keys/new', /which is handed over/],
    ['elsewhere/questions/new', /which is handed over/],
    ['elsewhere/runner/new', /which is handed over/],
  ] as const) {
    await chmod(unlisted, place.includes('unlisted') ? 0o300 : 0o700);
    await assert.rejects(
      claimFolder({
        ...places,
        practicePlace: places.practiceFolder,
        folder: `${folder}/${place}`,
      }),
      reason,
      place,
    );
    await chmod(unlisted, 0o700);
    assert.deepEqual(await listState(folder), before, place);
  }

  for (const [place, reason] of [
    [`readers/${readerId}/new`, /must be outside/],
    ['moved/new', /which is handed over/],
  ] as const) {
    const outFolder = join(folder, place);

    await assert.rejects(exportReaderPackets({ ...places, outFolder }), reason);
    await assert.rejects(
      exportOpenQuestions({ ...places, readerCaseId, outFolder }),
      reason,
    );
  }
  assert.deepEqual(await listState(folder), before);
});

test('an ordinary folder is fine, also when its files look like a packet', async () => {
  const { folder, places } = await createGrading();
  await mkdir(join(folder, 'ordinary/inputs'), { recursive: true });
  await mkdir(join(folder, 'ordinary/responses'));

  for (const name of ['index.json', 'questions.json', 'gradings.json']) {
    await writeFile(join(folder, 'ordinary', name), '{}');
  }
  await mkdir(join(folder, 'unlisted'));
  await chmod(join(folder, 'unlisted'), 0o300);

  for (const place of ['new', 'ordinary/new', 'unlisted/new']) {
    await exportReaderPackets({ ...places, outFolder: join(folder, place) });
  }
  await chmod(join(folder, 'unlisted'), 0o700);
});

test('a place that cannot be checked is refused', async () => {
  const { folder, places } = await createGrading();
  await exportReaderPackets({ ...places, outFolder: join(folder, 'readers') });
  await cp(join(folder, 'readers'), join(folder, 'closed'), {
    recursive: true,
  });
  await mkdir(join(folder, 'closed/inside'));
  await chmod(join(folder, 'closed'), 0o000);

  for (const place of ['closed/new', 'closed/inside/new']) {
    await assert.rejects(
      exportReaderPackets({ ...places, outFolder: join(folder, place) }),
      /EACCES|cannot be checked|which is handed over/,
    );
  }
  await chmod(join(folder, 'closed'), 0o700);
  assert.deepEqual(await readdir(join(folder, 'closed/inside')), []);
});

test('an error while a place is checked refuses it', async () => {
  const { folder, places } = await createGrading();
  const outFolder = join(folder, 'ordinary/readers');
  await mkdir(join(folder, 'ordinary'));
  const before = await listState(folder);

  for (const [name, isHit, reason] of [
    ['lstat', `ordinary/${toHandOverMark().path}`, /cannot be checked/],
    ['lstat', 'ordinary/readers', /EACCES/],
    ['realpath', 'ordinary/readers', /EACCES/],
  ] as const) {
    using _ = hookFiles({
      name,
      before: (target) => {
        if (target.endsWith(isHit)) {
          throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
        }
      },
    });

    await assert.rejects(
      exportReaderPackets({ ...places, outFolder }),
      reason,
      name,
    );
  }
  assert.deepEqual(await listState(folder), before);
});

test('a lost or changed record of a place stops the next hand-over', async () => {
  const { folder, places } = await createGrading();
  const outFolder = join(folder, 'readers');
  const records = join(places.batchFolder, 'places');
  const aside = join(folder, 'aside');
  assert.deepEqual((await readdir(records)).toSorted(), ['1.txt', '2.txt']);
  await cp(records, aside, { recursive: true });

  for (const [change, reason] of [
    [() => rm(join(records, '1.txt')), /has lost a record/],
    [() => rm(records, { recursive: true }), /ENOENT/],
    [
      async () => {
        await rm(records, { recursive: true });
        await mkdir(records);
      },
      /must be the practice folder of the freeze/,
    ],
    [
      () => rename(join(records, '2.txt'), join(records, '1.txt')),
      /must be the practice folder of the freeze/,
    ],
    [
      () => writeFile(join(records, 'more.txt'), folder),
      /has another file in it/,
    ],
  ] as const) {
    await change();

    await assert.rejects(exportReaderPackets({ ...places, outFolder }), reason);
    await assert.rejects(stat(outFolder), { code: 'ENOENT' });
    await rm(records, { recursive: true, force: true });
    await cp(aside, records, { recursive: true });
  }
  await exportReaderPackets({ ...places, outFolder });
});

test('a hand-over that is gone still counts, and so does its place', async () => {
  const { folder, places } = await createGrading();
  const readers = join(folder, 'readers');
  await exportReaderPackets({ ...places, outFolder: readers });
  await rename(readers, join(folder, 'sent'));
  await mkdir(readers);

  await assert.rejects(
    exportReaderPackets({ ...places, outFolder: join(readers, 'again') }),
    /must be outside/,
  );
  assert.deepEqual(await readdir(readers), []);
});

test('a hand-over made through a link is known by its real place', async () => {
  const { folder, places } = await createGrading();
  const link = join(folder, 'link');
  await mkdir(join(folder, 'real'));
  await symlink(join(folder, 'real'), link);
  await exportReaderPackets({ ...places, outFolder: join(link, 'readers') });
  await rm(link);

  await assert.rejects(
    exportReaderPackets({
      ...places,
      outFolder: join(folder, 'real/readers/again'),
    }),
    /must be outside/,
  );
});

test('a batch cannot be frozen inside a packet or the practice folder', async () => {
  const other = await createPlan();
  await freezeBatch(other.places);
  const packet = join(other.folder, 'runner-copy');
  await cp(other.places.runnerFolder, packet, { recursive: true });
  await chmod(packet, 0o300);
  const { places } = await createPlan();

  for (const [holder, reason] of [
    [packet, /which is handed over/],
    [join(places.practiceFolder, 'pair-1/reader-1'), /must be outside/],
  ] as const) {
    const batchFolder = join(holder, 'batch');

    await assert.rejects(freezeBatch({ ...places, batchFolder }), reason);
    await assert.rejects(stat(batchFolder), { code: 'ENOENT' });
    await assert.rejects(stat(places.runnerFolder), { code: 'ENOENT' });
  }
  await chmod(packet, 0o700);
});

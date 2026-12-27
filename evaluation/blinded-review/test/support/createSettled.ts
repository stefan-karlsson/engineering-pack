import { spawnSync } from 'node:child_process';
import { lstat, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { BatchPlace } from '../../src/batch/readBatch.ts';
import { exportReaderPackets } from '../../src/responses/exportReaderPackets.ts';
import { createGrading } from './createGrading.ts';

/** A trial that only has to be finished, with every kind of hand-over. */
async function createSettled() {
  const trial = await createGrading();
  const readers = join(trial.folder, 'readers');
  await exportReaderPackets({ ...trial.places, outFolder: readers });
  await trial.submitEveryFirst();
  await trial.release();

  for (const assignment of (await trial.readCurrent()).assignments) {
    await trial.submitSecond(assignment);
    await trial.settle(assignment);
  }

  return { ...trial, readers };
}

/** Runs the command itself, as a curator does. */
function runFinish(place: BatchPlace, ...more: readonly string[]) {
  return spawnSync(
    process.execPath,
    [
      join(import.meta.dirname, '../../src/main.ts'),
      ...['finish', ...more],
      ...['--cases', place.casesFolder, '--keys', place.keysFolder],
      ...['--batch', place.batchFolder, '--kept', place.keptFile],
    ],
    { encoding: 'utf8' },
  );
}

/** Every path with its size, mode and time. Only the lock may be touched. */
async function listState(folder: string) {
  const names = await readdir(folder, { recursive: true });

  return Promise.all(
    names
      .filter((name) => !/(^|\/)(batch|batch\/lock\.db.*)$/.test(name))
      .toSorted()
      .map(async (name) => {
        const { size, mode, mtimeMs } = await lstat(join(folder, name));

        return [name, size, mode, mtimeMs];
      }),
  );
}

export { createSettled, listState, runFinish };

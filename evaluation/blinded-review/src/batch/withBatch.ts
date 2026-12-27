import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { checkRealFolder } from '../files/safeFiles.ts';
import { type BatchPlace, type OpenBatch, readBatch } from './readBatch.ts';

/** The result code of SQLite for a database that somebody else has locked. */
const sqliteBusy = 5;

/**
 * Reads the current version of a batch and does one step with it, while no
 * other command can touch the batch. The operating system holds the lock, so a
 * command that is killed leaves none behind.
 */
async function withBatch<Result>(
  place: BatchPlace,
  work: (open: OpenBatch) => Promise<Result>,
) {
  await checkRealFolder(place.batchFolder);
  const lock = new DatabaseSync(join(place.batchFolder, 'lock.db'), {
    timeout: 0,
  });

  try {
    takeLock(lock);

    return await work(await readBatch(place));
  } finally {
    lock.close();
  }
}

function takeLock(lock: DatabaseSync) {
  try {
    lock.exec('BEGIN EXCLUSIVE');
  } catch (error) {
    if ((error as { readonly errcode?: number }).errcode !== sqliteBusy) {
      throw error;
    }

    throw new Error(
      'Another command is using this batch. Try again when it is done.',
      { cause: error },
    );
  }
}

export { withBatch };

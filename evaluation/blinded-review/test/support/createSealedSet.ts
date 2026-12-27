import { cp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createScratch } from './createScratch.ts';

const practiceFolder = join(import.meta.dirname, '../../calibration');

/** Copies the public practice cases and gives the copy a salt. */
async function createSealedSet() {
  const folder = await createScratch();
  const casesFolder = join(folder, 'cases');
  const keysFolder = join(folder, 'keys');
  await cp(join(practiceFolder, 'cases'), casesFolder, { recursive: true });
  await cp(join(practiceFolder, 'answers'), keysFolder, { recursive: true });
  await writeFile(join(keysFolder, 'seal-salt'), 'ab'.repeat(32));

  return { folder, casesFolder, keysFolder };
}

export { createSealedSet, practiceFolder };

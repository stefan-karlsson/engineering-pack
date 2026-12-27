import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after } from 'node:test';

/** Makes a folder that is removed when the tests of the file are done. */
async function createScratch() {
  const folder = await mkdtemp(join(tmpdir(), 'blinded-review-'));
  after(() => rm(folder, { recursive: true, force: true }));

  return folder;
}

export { createScratch };

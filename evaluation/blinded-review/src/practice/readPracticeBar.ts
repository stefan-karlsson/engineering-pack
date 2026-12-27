import { join } from 'node:path';
import { PracticeBar } from '../contracts/gradingContracts.ts';
import {
  checkRealFolder,
  parseContract,
  readTextFile,
} from '../files/safeFiles.ts';
import { toDigest } from '../files/toDigest.ts';

/**
 * Reads the bar of a practice folder once. The digest and the bar come from the
 * same bytes, so use both and never read the file again.
 */
async function readPracticeBar(practiceFolder: string) {
  await checkRealFolder(practiceFolder);
  const path = join(practiceFolder, 'bar.json');
  const { text } = await readTextFile(path);

  return {
    bar: parseContract({ path, schema: PracticeBar, text }),
    digest: toDigest(text),
  };
}

export { readPracticeBar };

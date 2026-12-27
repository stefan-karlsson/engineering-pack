import type { CaseCommitment } from '../contracts/caseContracts.ts';
import { readTextFiles } from '../files/safeFiles.ts';
import { toDigest, toFolderDigest } from '../files/toDigest.ts';
import { type CaseFolders, readCaseSet, readSealSalt } from './readCaseSet.ts';

/**
 * Reads a set of matched pairs with its seal. The seal covers every case, key
 * and oracle, and a random salt, so any later change shows.
 */
async function readSealedSet(folders: CaseFolders) {
  const { casesFolder, keysFolder } = folders;
  const families = await readCaseSet(folders);
  const salt = await readSealSalt(keysFolder);
  const [cases, keys] = await Promise.all(
    [casesFolder, keysFolder].map(async (folder) =>
      toFolderDigest(await readTextFiles(folder)),
    ),
  );
  const seal = toDigest(JSON.stringify({ salt, cases, keys }));

  return { families, commitment: { seal } satisfies CaseCommitment };
}

interface CheckSealInput {
  readonly seal: string;
  /** Who else names a seal, by the name of the file. */
  readonly records: Readonly<Record<string, { readonly seal: string }>>;
}

/** Refuses a record that was made for another set of cases. */
function checkSeal(input: CheckSealInput) {
  const { seal, records } = input;
  const wrong = Object.entries(records)
    .filter(([, record]) => record.seal !== seal)
    .map(([name]) => name);

  if (wrong.length > 0) {
    throw new Error(`Made for another set of cases: ${wrong.join(', ')}.`);
  }
}

export { checkSeal, readSealedSet };

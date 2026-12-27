import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { CaseKey, type Snapshot } from '../contracts/caseContracts.ts';
import {
  checkRealFolder,
  checkSeparateFolders,
  readContract,
  readTextFile,
  readTextFiles,
  type TextFile,
} from '../files/safeFiles.ts';
import { toDigest, toFolderDigest } from '../files/toDigest.ts';

interface CaseFolders {
  readonly casesFolder: string;
  readonly keysFolder: string;
}

/** One case with its files, its digests and its key. */
interface ReviewCase {
  readonly key: CaseKey;
  readonly files: readonly TextFile[];
  readonly snapshot: Snapshot;
}

/** A defective case and its clean counterpart. */
interface CaseFamily {
  readonly familyId: string;
  readonly defective: ReviewCase;
  readonly clean: ReviewCase;
}

const caseEntries = ['base', 'change.md', 'head', 'requirements.md'];

/** Reads a whole set and refuses it unless every family is a matched pair. */
async function readCaseSet(
  folders: CaseFolders,
): Promise<readonly CaseFamily[]> {
  const { casesFolder, keysFolder } = folders;
  await Promise.all([casesFolder, keysFolder].map(checkRealFolder));
  await checkSeparateFolders({ folders: [casesFolder, keysFolder] });
  const keyFiles = (await readdir(keysFolder)).filter((name) =>
    name.endsWith('.json'),
  );
  const keys = await Promise.all(
    keyFiles.map(async (name) => {
      const key = await readContract({
        path: join(keysFolder, name),
        schema: CaseKey,
      });

      if (name !== `${key.caseId}.json`) {
        throw new Error(`${name} must be named after its case.`);
      }

      return key;
    }),
  );
  const keyed = keys.map(({ caseId }) => caseId).toSorted();
  const found = (await readdir(casesFolder)).toSorted();

  if (keyed.length === 0 || keyed.join() !== found.join()) {
    throw new Error('Every case needs one key, and every key needs one case.');
  }

  const cases = await Promise.all(
    keys.map((key) => readReviewCase({ casesFolder, key })),
  );

  return [...Map.groupBy(cases, ({ key }) => key.familyId)]
    .map(([familyId, members]) => toMatchedFamily({ familyId, members }))
    .toSorted((left, right) => left.familyId.localeCompare(right.familyId));
}

interface ReadReviewCaseInput {
  readonly casesFolder: string;
  readonly key: CaseKey;
}

async function readReviewCase(input: ReadReviewCaseInput): Promise<ReviewCase> {
  const { casesFolder, key } = input;
  const folder = join(casesFolder, key.caseId);
  const files = await readTextFiles(folder);
  const entries = (await readdir(folder)).toSorted();

  if (entries.join() !== caseEntries.join()) {
    throw new Error(`${key.caseId} must hold only ${caseEntries.join(', ')}.`);
  }

  return { key, files, snapshot: toSnapshot(files) };
}

function toSnapshot(files: readonly TextFile[]): Snapshot {
  const inFolder = (name: string) =>
    toFolderDigest(
      files
        .filter(({ path }) => path.startsWith(`${name}/`))
        .map((file) => ({ ...file, path: file.path.slice(name.length + 1) })),
    );
  const ofFile = (name: string) =>
    toDigest(files.find(({ path }) => path === name)?.text ?? '');

  return {
    requirements: ofFile('requirements.md'),
    change: ofFile('change.md'),
    base: inFolder('base'),
    head: inFolder('head'),
  };
}

interface FamilyMembers {
  readonly familyId: string;
  readonly members: readonly ReviewCase[];
}

function toMatchedFamily(family: FamilyMembers): CaseFamily {
  const { familyId, members } = family;
  const [first, second, ...rest] = members.toSorted(
    (left, right) => right.key.defects.length - left.key.defects.length,
  );

  if (
    !first ||
    !second ||
    rest.length > 0 ||
    first.key.defects.length === 0 ||
    second.key.defects.length > 0
  ) {
    throw new Error(`${familyId} needs one defective and one clean case.`);
  }

  const different = [
    ...(['language', 'track'] as const).filter(
      (field) => first.key[field] !== second.key[field],
    ),
    ...(['requirements', 'change', 'base'] as const).filter(
      (part) => first.snapshot[part] !== second.snapshot[part],
    ),
  ];

  if (different.length > 0) {
    throw new Error(
      `The two cases of ${familyId} differ in ${different.join(', ')}.`,
    );
  }

  if (first.snapshot.head === second.snapshot.head) {
    throw new Error(`The two cases of ${familyId} have the same change.`);
  }

  return { familyId, defective: first, clean: second };
}

interface HeadFilesInput {
  readonly reviewCase: ReviewCase;
}

/** The files of the change, with paths relative to the project. */
function listHeadFiles(input: HeadFilesInput) {
  return input.reviewCase.files
    .filter(({ path }) => path.startsWith('head/'))
    .map((file) => ({ ...file, path: file.path.slice('head/'.length) }));
}

/** Reads the random text that keeps a guessed case from matching the seal. */
async function readSealSalt(keysFolder: string) {
  const { text } = await readTextFile(join(keysFolder, 'seal-salt'));

  if (!/^[0-9a-f]{64}\n?$/.test(text)) {
    throw new Error('seal-salt must hold 32 random bytes as hex.');
  }

  return text.trim();
}

export type { CaseFamily, CaseFolders, ReviewCase };
export { listHeadFiles, readCaseSet, readSealSalt };

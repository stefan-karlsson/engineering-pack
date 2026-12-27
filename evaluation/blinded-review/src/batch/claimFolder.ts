import { lstat, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { CaseFolders } from '../cases/readCaseSet.ts';
import {
  checkSeparateFolders,
  checkUnused,
  isMissing,
  readTextFile,
  type TextFile,
  toRealPath,
} from '../files/safeFiles.ts';
import { writeBatchFile } from './readBatch.ts';

/** Where the batch writes down the practice folder and every hand-over. */
const placesName = 'places';
/** Every folder that a command makes for somebody else has this file in it. */
const markName = 'BLINDED-REVIEW-HAND-OVER.txt';

interface BatchLocation {
  readonly batchFolder: string;
  /** From the frozen batch, so a lost record in `places` cannot hide it. */
  readonly practicePlace: string;
}

interface ClaimFolderInput extends CaseFolders, BatchLocation {
  /** Does not exist yet. */
  readonly folder: string;
}

/**
 * Takes a new folder for a hand-over and returns its real path. It must be
 * apart from the cases, the keys, the batch and every place the batch wrote
 * down, so handing over one never hands over another. Nothing is written until
 * all of that is checked.
 */
async function claimFolder(input: ClaimFolderInput) {
  const { casesFolder, keysFolder, batchFolder, folder } = input;
  const path = await toRealPath(folder);
  await checkUnused(path);
  await checkSeparateFolders({
    folders: [path, casesFolder, keysFolder, batchFolder],
    realPaths: await readPlaces(input),
  });
  await checkOutsideHandOvers(path);
  await recordPlace({ batchFolder, path });

  return path;
}

/**
 * Reads the places in the order they were written down. The first one is the
 * practice folder. It refuses a gap, and a first place that is not the frozen
 * one. It cannot see that the newest records are gone.
 */
async function readPlaces(location: BatchLocation) {
  const { batchFolder, practicePlace } = location;
  const folder = join(batchFolder, placesName);
  const names = await readdir(folder);
  const expected = names.map((_, index) => `${index + 1}.txt`);

  if (!isDeepStrictEqual(names.toSorted(), expected.toSorted())) {
    throw new Error(`${folder} has lost a record, or has another file in it.`);
  }

  const places = await Promise.all(
    expected.map(async (name) => (await readTextFile(join(folder, name))).text),
  );

  if (places[0] !== practicePlace) {
    throw new Error(
      `${join(folder, '1.txt')} must be the practice folder of the freeze, ${practicePlace}.`,
    );
  }

  return places;
}

/** Refuses a batch that was moved into a hand-over or the practice folder. */
async function checkBatchPlace(location: BatchLocation) {
  const { batchFolder } = location;
  await checkSeparateFolders({
    folders: [batchFolder],
    realPaths: await readPlaces(location),
  });
  await checkOutsideHandOvers(batchFolder);
}

interface RecordPlaceInput {
  readonly batchFolder: string;
  /** A real path. The folder may be gone later. */
  readonly path: string;
}

async function recordPlace(input: RecordPlaceInput) {
  const { batchFolder, path } = input;
  const names = await readdir(join(batchFolder, placesName));
  await writeBatchFile({
    batchFolder,
    path: `${placesName}/${names.length + 1}.txt`,
    text: path,
  });
}

/**
 * Refuses a hand-over and every place inside one, also when that was moved or copied. It
 * looks for the mark by name, so a folder that cannot be listed hides nothing.
 */
async function checkOutsideHandOvers(folder: string) {
  const path = await toRealPath(folder);

  for (const holder of [path, ...listHolders(path)]) {
    if (await hasMark(holder)) {
      throw new Error(`${path} is in ${holder}, which is handed over.`);
    }
  }
}

function listHolders(path: string): readonly string[] {
  const holder = dirname(path);

  return holder === path ? [] : [holder, ...listHolders(holder)];
}

async function hasMark(holder: string) {
  try {
    await lstat(join(holder, markName));

    return true;
  } catch (error) {
    if (isMissing(error)) {
      return false;
    }

    throw new Error(`${holder} cannot be checked, so it is refused.`, {
      cause: error,
    });
  }
}

/** The mark of a folder that is handed over, alone or with what is around it. */
function toHandOverMark(folder = ''): TextFile {
  return {
    path: folder === '' ? markName : `${folder}/${markName}`,
    text: 'This folder is made to be handed over. Keep nothing private in it.\n',
    isExecutable: false,
  };
}

export {
  checkBatchPlace,
  checkOutsideHandOvers,
  claimFolder,
  placesName,
  recordPlace,
  toHandOverMark,
};

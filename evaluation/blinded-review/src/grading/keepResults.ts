import { constants } from 'node:fs';
import { mkdir, open, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { writeBatchFile } from '../batch/readBatch.ts';
import {
  checkRealFolder,
  readTextFile,
  toJsonFile,
} from '../files/safeFiles.ts';

/** Holds the results for the curator and nothing else. */
const privateName = 'private';
const resultsPattern = /^results-([1-9]\d*)\.json$/;

interface KeepResultsInput {
  readonly batchFolder: string;
  /** Each version of the batch has its own results. */
  readonly version: number;
  readonly results: unknown;
}

/**
 * Writes the results of this version, or finds that the same results are
 * there. It changes nothing, permissions included, until every file in the
 * folder is known to belong there.
 */
async function keepResults(input: KeepResultsInput) {
  const { batchFolder, version, results } = input;
  const folder = join(batchFolder, privateName);
  const { text } = toJsonFile({ path: '', value: results });
  const name = `results-${version}.json`;
  const kept = (await makeFolder(folder))
    ? new Map<string, string>()
    : await readKept({ folder, version });

  if (kept.has(name) && kept.get(name) !== text) {
    throw new Error(
      `${join(folder, name)} is not what this batch gives. Delete it and run finish again.`,
    );
  }

  await setMode({ path: folder, mode: 0o700 });

  for (const keptName of kept.keys()) {
    await setMode({ path: join(folder, keptName), mode: 0o400 });
  }

  if (!kept.has(name)) {
    await writeBatchFile({ batchFolder, path: `${privateName}/${name}`, text });
  }
}

/** Tells whether the folder is new. Only a new one needs no check. */
async function makeFolder(folder: string) {
  try {
    await mkdir(folder, { mode: 0o700 });

    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      return false;
    }

    throw error;
  }
}

interface ReadKeptInput {
  readonly folder: string;
  readonly version: number;
}

/**
 * Reads the results that are there, up to this version. Anything else means
 * that the folder is a hand-over or has another use, so it is refused.
 */
async function readKept(input: ReadKeptInput) {
  const { folder, version } = input;
  await checkRealFolder(folder);
  const names = await readdir(folder);

  for (const name of names) {
    const found = Number(resultsPattern.exec(name)?.[1]);

    if (!(found <= version)) {
      throw new Error(
        `${folder} is only for the results of this batch, and ${name} is not one. Move it out and run finish again.`,
      );
    }
  }

  return new Map(
    await Promise.all(
      names.map(
        async (name) =>
          [name, (await readTextFile(join(folder, name))).text] as const,
      ),
    ),
  );
}

interface SetModeInput {
  readonly path: string;
  readonly mode: number;
}

/** Never follows a link. */
async function setMode({ path, mode }: SetModeInput) {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);

  try {
    await handle.chmod(mode);
  } finally {
    await handle.close();
  }
}

export { keepResults };

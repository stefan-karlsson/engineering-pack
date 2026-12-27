import { lstat, readdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { toHandOverMark } from '../batch/claimFolder.ts';
import { listCaseNames } from '../batch/listSecrets.ts';
import {
  type BatchPlace,
  type OpenBatch,
  readRecordedResponses,
  toKeys,
  writeBatchFile,
} from '../batch/readBatch.ts';
import { withBatch } from '../batch/withBatch.ts';
import { KeyRelease } from '../contracts/batchContracts.ts';
import type { CaseKey } from '../contracts/caseContracts.ts';
import type { ReleasedKey } from '../contracts/gradingContracts.ts';
import { checkDisclosures } from '../files/checkDisclosures.ts';
import {
  parseContract,
  readTextFile,
  readTextFiles,
  type TextFile,
  toJsonFile,
  writeFolder,
} from '../files/safeFiles.ts';
import { toDigest } from '../files/toDigest.ts';
import { readFirstPass } from './storedPasses.ts';

const recordName = 'release.json';
/** Holds one folder per reader. Send each reader only their own. */
const publishedName = 'released';
const stagedName = 'released.partial';

/**
 * Writes down who gets which key, and why they may. No key goes out yet. The
 * digest it returns goes to the keeper. Running it again gives the same digest.
 */
async function prepareRelease(place: BatchPlace) {
  return withBatch(place, async (open) => {
    const found = await findRelease(open);

    if (found) {
      return { releaseDigest: found.digest };
    }

    const { text } = await createRelease({
      open,
      batchDigest: open.batchDigest,
    });
    await writeBatchFile({ ...open, path: recordName, text });

    return { releaseDigest: toDigest(text) };
  });
}

/**
 * Publishes every key at once, exactly as the keeper has it on record. After a
 * failure, run it again: it starts over, or finds that the keys are out.
 */
async function releaseKeys(place: BatchPlace) {
  return withBatch(place, async (open) => {
    const release = await findRelease(open);

    if (!release) {
      throw new Error('Prepare the release first.');
    }

    if (!release.isKept) {
      throw new Error('The keeper has no receipt of this release yet.');
    }

    const folder = join(open.batchFolder, publishedName);

    if (!release.isPublished) {
      const staged = join(open.batchFolder, stagedName);
      await rm(staged, { recursive: true, force: true });
      await writeFolder({ folder: staged, files: release.files });
      await rename(staged, folder);
      await checkKeysAreOut(open);
    }

    return { releaseDigest: release.digest, folder };
  });
}

/** Refuses to go on unless the recorded release is out, whole and unchanged. */
async function checkKeysAreOut(open: OpenBatch) {
  if (!(await findRelease(open))?.isPublished) {
    throw new Error('The keys are not out yet.');
  }
}

/**
 * Finds the release and holds it against a new one made from the first passes,
 * the receipts and the keys. A record that differs in any way is refused.
 */
async function findRelease(open: OpenBatch) {
  const { batchFolder, batch, kept } = open;
  const names = await readdir(batchFolder);

  if (!names.includes(recordName)) {
    if (kept.release || names.includes(publishedName)) {
      throw new Error('The record of the key release is gone. Put it back.');
    }

    return undefined;
  }

  const path = join(batchFolder, recordName);
  const { text } = await readTextFile(path);
  const { batchDigest, handOuts } = parseContract({
    path,
    schema: KeyRelease,
    text,
  });
  const expected = await createRelease({ open, batchDigest });
  const areAllReadersInIt = batch.assignments.every(
    ({ readerCaseId, readerIds }) =>
      readerIds.every((readerId) =>
        handOuts.some(
          (item) =>
            item.readerCaseId === readerCaseId && item.readerId === readerId,
        ),
      ),
  );
  const digest = toDigest(text);
  const isKept = kept.release === digest;

  if (
    text !== expected.text ||
    !areAllReadersInIt ||
    (kept.release !== undefined && !isKept)
  ) {
    throw new Error('The record of the key release is not the right one.');
  }

  const { files } = expected;
  const areFilesOut = await isOut({ batchFolder, files });

  if (!areFilesOut && batchDigest !== open.batchDigest) {
    throw new Error('The record of the key release is of an older version.');
  }

  const isPublished = isKept && areFilesOut;

  return { digest, files, isKept, isPublished };
}

interface PublishedInput {
  readonly batchFolder: string;
  readonly files: readonly TextFile[];
}

async function isOut(input: PublishedInput) {
  const folder = join(input.batchFolder, publishedName);

  if (!(await lstat(folder).catch(() => undefined))) {
    return false;
  }

  const toComparable = (files: readonly TextFile[]) =>
    files.map(({ path, text }) => `${path}\n${text}`).toSorted();

  if (
    !isDeepStrictEqual(
      toComparable(await readTextFiles(folder)),
      toComparable(input.files),
    )
  ) {
    throw new Error(
      `${folder} does not hold the recorded release. Put the recorded files back.`,
    );
  }

  return true;
}

interface CreateReleaseInput {
  readonly open: OpenBatch;
  /** The version of the batch that the release belongs to. */
  readonly batchDigest: string;
}

/** Makes the record and the key files. The same input gives the same text. */
async function createRelease(input: CreateReleaseInput) {
  const { open, batchDigest } = input;
  const { batchFolder, families, versions } = open;
  const version = versions.find(({ digest }) => digest === batchDigest);

  if (!version) {
    throw new Error('The key release belongs to another batch.');
  }

  const { responses } = await readRecordedResponses({ batchFolder, open });
  const keys = toKeys(open);
  const handOuts: KeyRelease['handOuts'] = [];
  const readerIds = new Set(
    version.batch.assignments.flatMap((assignment) => assignment.readerIds),
  );
  const files: TextFile[] = [
    toHandOverMark(),
    ...Array.from(readerIds, (readerId) => toHandOverMark(readerId)),
  ];

  for (const assignment of version.batch.assignments) {
    const { readerCaseId, readerIds, caseId } = assignment;
    const key = keys.get(caseId);

    if (!key) {
      throw new Error(`${readerCaseId} has no key.`);
    }

    for (const readerId of readerIds) {
      const { digest } = await readFirstPass({
        batchFolder,
        open,
        assignment,
        responses,
        personId: readerId,
      });
      const file = toJsonFile({
        path: `${readerId}/${readerCaseId}.json`,
        value: toReleasedKey({ readerCaseId, key }),
      });
      files.push(file);
      handOuts.push({
        readerId,
        readerCaseId,
        firstPassDigest: digest,
        keyDigest: toDigest(file.text),
      });
    }
  }

  checkDisclosures({ files, terms: listCaseNames(families) });
  const record: KeyRelease = { batchDigest, handOuts };

  return { files, text: toJsonFile({ path: '', value: record }).text };
}

interface ToReleasedKeyInput {
  readonly readerCaseId: string;
  readonly key: CaseKey;
}

/** The part of a key that says what is wrong, under the name readers know. */
function toReleasedKey(input: ToReleasedKeyInput): ReleasedKey {
  const { readerCaseId, key } = input;
  const { expectedVerdict, defects, soundBehaviour } = key;

  return { readerCaseId, expectedVerdict, defects, soundBehaviour };
}

export {
  checkKeysAreOut,
  findRelease,
  prepareRelease,
  releaseKeys,
  toReleasedKey,
};

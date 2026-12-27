import { mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { CaseFolders } from '../cases/readCaseSet.ts';
import { checkSeal, readSealedSet } from '../cases/readSealedSet.ts';
import {
  Batch,
  KeptReceipts,
  RecordedResponses,
} from '../contracts/batchContracts.ts';
import {
  checkRealFolder,
  checkUnused,
  parseContract,
  readContract,
  readTextFile,
  toJsonFile,
} from '../files/safeFiles.ts';
import { toDigest } from '../files/toDigest.ts';
import { checkBatch, checkNextVersion } from './checkBatch.ts';

interface BatchPlace extends CaseFolders {
  /** Where the curator keeps the batch and everything that is handed in. */
  readonly batchFolder: string;
  /** The digests that somebody other than the curator keeps. */
  readonly keptFile: string;
}

/**
 * Reads every version of a batch and checks it against the sealed cases and
 * against the digests that somebody else kept.
 */
async function readBatch(place: BatchPlace) {
  const { batchFolder, keptFile } = place;
  const { families, commitment } = await readSealedSet(place);
  const kept = await readContract({ path: keptFile, schema: KeptReceipts });
  const versionsFolder = join(batchFolder, 'versions');
  await checkRealFolder(batchFolder);
  await checkRealFolder(versionsFolder);
  const names = await readdir(versionsFolder);
  const expected = kept.batch.map((_, index) => `${index + 1}.json`);

  if (!isDeepStrictEqual(names.toSorted(), expected.toSorted())) {
    throw new Error(
      `The keeper has receipts of ${expected.length} versions, and the batch has ${names.length}. The keeper needs the sha256 of every file in versions, from the first to the last.`,
    );
  }

  const versions: { readonly batch: Batch; readonly digest: string }[] = [];

  for (const [index, digest] of kept.batch.entries()) {
    const path = join(versionsFolder, `${index + 1}.json`);
    const { text } = await readTextFile(path);

    if (toDigest(text) !== digest) {
      throw new Error(`${path} is not the version that was kept.`);
    }

    const batch = parseContract({ path, schema: Batch, text });
    const previous = versions.at(-1)?.batch;
    checkSeal({ seal: commitment.seal, records: { 'the batch': batch } });
    checkBatch({ batch, families });

    if (previous) {
      checkNextVersion({ previous, next: batch });
    } else if (batch.version !== 1) {
      throw new Error(`${path} must be version 1.`);
    }

    versions.push({ batch, digest });
  }

  const [first] = versions;
  const current = versions.at(-1);

  if (!first || !current) {
    throw new Error('The batch has no version.');
  }

  if (current.batch.bar !== kept.bar) {
    throw new Error('The batch was held to another practice bar.');
  }

  return {
    batchFolder,
    families,
    kept,
    versions,
    batch: current.batch,
    batchDigest: current.digest,
    /** The digest that the runner got. It never changes. */
    frozenDigest: first.digest,
  };
}

type OpenBatch = Awaited<ReturnType<typeof readBatch>>;

interface WriteVersionInput {
  readonly batchFolder: string;
  readonly batch: Batch;
}

async function writeVersion(input: WriteVersionInput) {
  const { batchFolder, batch } = input;
  const { text } = toJsonFile({ path: '', value: Batch.parse(batch) });
  await writeBatchFile({
    batchFolder,
    path: `versions/${batch.version}.json`,
    text,
  });

  return { version: batch.version, batchDigest: toDigest(text) };
}

interface ReadRecordedInput {
  readonly batchFolder: string;
  readonly open: OpenBatch;
}

/** Reads the responses that readers grade, and refuses an edited file. */
async function readRecordedResponses(input: ReadRecordedInput) {
  const { batchFolder, open } = input;
  const path = join(batchFolder, 'responses.json');
  const { text } = await readTextFile(path);

  if (toDigest(text) !== open.kept.responses) {
    throw new Error(`${path} is not the file that was kept.`);
  }

  const recorded = parseContract({ path, schema: RecordedResponses, text });

  if (
    recorded.batchDigest !== open.frozenDigest ||
    recorded.runsDigest !== open.kept.runs
  ) {
    throw new Error(`${path} was made for another batch or other runs.`);
  }

  return recorded;
}

interface WriteBatchFileInput {
  readonly batchFolder: string;
  /** Relative to the batch folder. */
  readonly path: string;
  readonly text: string;
}

/**
 * Writes a read-only file into the batch, whole or not at all. Refuses a path
 * that is taken. Only one command at a time may do this. See withBatch.ts.
 */
async function writeBatchFile(input: WriteBatchFileInput) {
  const { batchFolder, path, text } = input;
  const target = join(batchFolder, path);
  const partial = join(batchFolder, 'file.partial');
  await checkUnused(target);
  await rm(partial, { force: true });
  await writeFile(partial, text, { flag: 'wx', flush: true, mode: 0o400 });
  await mkdir(dirname(target), { recursive: true, mode: 0o700 });
  await rename(partial, target);
}

/** Every key by the case identifier of the curator. */
function toKeys({ families }: OpenBatch) {
  return new Map(
    families.flatMap(({ defective, clean }) =>
      [defective, clean].map(({ key }) => [key.caseId, key]),
    ),
  );
}

export type { BatchPlace, OpenBatch };
export {
  readBatch,
  readRecordedResponses,
  toKeys,
  writeBatchFile,
  writeVersion,
};

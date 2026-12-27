import * as zod from 'zod';
import {
  type BatchPlace,
  type OpenBatch,
  readRecordedResponses,
  toKeys,
  writeBatchFile,
} from '../batch/readBatch.ts';
import { withBatch } from '../batch/withBatch.ts';
import {
  Adjudication,
  ClaimReading,
  KeyComparison,
} from '../contracts/gradingContracts.ts';
import { parseContract, readTextFile } from '../files/safeFiles.ts';
import { toDigest } from '../files/toDigest.ts';
import { toRosterCase } from '../responses/toRosterCase.ts';
import { checkAdjudication } from './checkAdjudication.ts';
import { checkComparisons } from './checkComparisons.ts';
import { checkReadings } from './checkReadings.ts';
import { compareReaders } from './compareReaders.ts';
import { checkKeysAreOut, findRelease } from './keyRelease.ts';
import {
  type GradedCase,
  type Pass,
  readFirstPass,
  readStored,
  toHandInName,
} from './storedPasses.ts';

interface HandInInput extends BatchPlace {
  readonly pass: Pass;
  readonly readerCaseId: string;
  readonly personId: string;
  readonly file: string;
}

/**
 * Stores what one person made for one case, unchanged and once. The person
 * reports the digest of their own file to whoever keeps the receipts.
 */
async function handIn(input: HandInInput) {
  return withBatch(input, (open) => storeHandIn({ ...input, open }));
}

interface StoreHandInInput extends HandInInput {
  readonly open: OpenBatch;
}

async function storeHandIn(input: StoreHandInInput) {
  const { batchFolder, open, pass, readerCaseId, personId, file } = input;
  const { responses } = await readRecordedResponses({ batchFolder, open });
  const assignment = open.batch.assignments.find(
    (item) => item.readerCaseId === readerCaseId,
  );

  if (!assignment) {
    throw new Error(`${readerCaseId} is not, or no longer, in the batch.`);
  }

  const people =
    pass === 'adjudication' ? [assignment.adjudicatorId] : assignment.readerIds;

  if (!people.includes(personId)) {
    throw new Error(`${personId} is not assigned to ${readerCaseId}.`);
  }

  if (pass !== 'first') {
    await checkKeysAreOut(open);
  } else if (await findRelease(open)) {
    throw new Error('The key release has begun, so no first pass is blind.');
  }

  const { text } = await readTextFile(file);
  await checkHandIn({
    batchFolder,
    open,
    assignment,
    responses,
    pass,
    personId,
    path: file,
    text,
  });
  await writeBatchFile({
    batchFolder,
    path: `${pass}/${toHandInName(input)}.json`,
    text,
  });

  return { digest: toDigest(text) };
}

interface CheckHandInInput extends GradedCase {
  readonly pass: Pass;
  readonly personId: string;
  readonly path: string;
  readonly text: string;
}

async function checkHandIn(input: CheckHandInInput) {
  const { pass, personId, path, text } = input;
  const cases = [toRosterCase(input)];

  switch (pass) {
    case 'first':
      checkReadings({
        readerId: personId,
        cases,
        readings: parseContract({
          path,
          text,
          schema: zod.array(ClaimReading),
        }),
      });
      break;
    case 'second':
      checkComparisons({
        readerId: personId,
        cases,
        keys: toKeys(input.open),
        readings: (await readFirstPass({ ...input, personId })).readings,
        comparisons: parseContract({
          path,
          text,
          schema: zod.array(KeyComparison),
        }),
      });
      break;
    case 'adjudication':
      checkAdjudication({
        adjudicatorId: personId,
        openQuestions: (await compareCase(input)).openQuestions,
        adjudication: parseContract({ path, text, schema: Adjudication }),
      });
      break;
    default:
      return pass satisfies never;
  }
}

/** Reads both passes of both readers of a case. */
async function readGradedSets(input: GradedCase) {
  const [first, second] = input.assignment.readerIds;
  const readPerson = async (personId: string) => ({
    readings: (await readFirstPass({ ...input, personId })).readings,
    comparisons: parseContract({
      ...(await readStored({ ...input, personId, pass: 'second' })),
      schema: zod.array(KeyComparison),
    }),
  });

  return {
    first: await readPerson(first),
    second: await readPerson(second),
  };
}

/** Compares the two readers of one case. */
async function compareCase(input: GradedCase) {
  return compareReaders({
    against: 'reader',
    cases: [toRosterCase(input)],
    keys: toKeys(input.open),
    ...(await readGradedSets(input)),
  });
}

/** Reads the decisions on a case and checks that none is missing. */
async function readAdjudication(input: GradedCase) {
  const { adjudicatorId } = input.assignment;
  const { openQuestions } = await compareCase(input);
  const adjudication = parseContract({
    ...(await readStored({
      ...input,
      personId: adjudicatorId,
      pass: 'adjudication',
    })),
    schema: Adjudication,
  });
  checkAdjudication({ adjudicatorId, openQuestions, adjudication });

  return adjudication;
}

export type { HandInInput };
export { compareCase, handIn, readAdjudication, readGradedSets };

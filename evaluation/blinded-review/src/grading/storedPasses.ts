import { join } from 'node:path';
import * as zod from 'zod';
import type { OpenBatch } from '../batch/readBatch.ts';
import type {
  Assignment,
  RecordedResponses,
} from '../contracts/batchContracts.ts';
import { ClaimReading } from '../contracts/gradingContracts.ts';
import { parseContract, readTextFile } from '../files/safeFiles.ts';
import { toDigest } from '../files/toDigest.ts';
import { toRosterCase } from '../responses/toRosterCase.ts';
import { checkReadings } from './checkReadings.ts';

/** What people hand in, one file per case and person. */
type Pass = 'first' | 'second' | 'adjudication';

/** One case with everything that is needed to check a hand-in. */
interface GradedCase {
  readonly batchFolder: string;
  readonly open: OpenBatch;
  readonly assignment: Assignment;
  readonly responses: RecordedResponses['responses'];
}

interface PersonInCase extends GradedCase {
  readonly personId: string;
}

interface ReadStoredInput extends PersonInCase {
  readonly pass: Pass;
}

function toHandInName(input: {
  readonly readerCaseId: string;
  readonly personId: string;
}) {
  return `${input.readerCaseId}.${input.personId}`;
}

/** Reads a stored file and refuses it unless its digest was kept. */
async function readStored(input: ReadStoredInput) {
  const { batchFolder, open, assignment, pass, personId } = input;
  const { readerCaseId } = assignment;
  const name = toHandInName({ readerCaseId, personId });
  const path = join(batchFolder, pass, `${name}.json`);
  const { text } = await readTextFile(path);
  const digest = toDigest(text);

  if (digest !== open.kept[pass][name]) {
    throw new Error(`${path} is not the file that ${personId} reported.`);
  }

  return { path, text, digest };
}

/** Reads one first pass and checks it again as if it had just come in. */
async function readFirstPass(input: PersonInCase) {
  const { path, text, digest } = await readStored({ ...input, pass: 'first' });
  const readings = parseContract({
    path,
    text,
    schema: zod.array(ClaimReading),
  });
  checkReadings({
    readerId: input.personId,
    cases: [toRosterCase(input)],
    readings,
  });

  return { readings, digest };
}

export type { GradedCase, Pass, PersonInCase };
export { readFirstPass, readStored, toHandInName };

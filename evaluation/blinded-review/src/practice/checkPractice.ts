import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import * as zod from 'zod';
import { readCaseSet } from '../cases/readCaseSet.ts';
import type { GradingTeam } from '../contracts/batchContracts.ts';
import {
  Adjudication,
  ClaimReading,
  KeyComparison,
  type PracticeBar,
  type PracticeRecord,
  PracticeRoster,
} from '../contracts/gradingContracts.ts';
import { checkRealFolder, readContract } from '../files/safeFiles.ts';
import { compareReaders, type GradedSet } from '../grading/compareReaders.ts';
import { listPracticeProblems } from './listPracticeProblems.ts';

/** The public practice set of this package. Nobody can bring another one. */
const practiceSet = join(import.meta.dirname, '../../calibration');

interface CheckPracticeInput {
  readonly team: GradingTeam;
  readonly pairId: string;
  /** The one reading of the bar. See readPracticeBar.ts. */
  readonly bar: PracticeBar;
  /**
   * Holds `bar.json` and one folder per pair. That folder has the decisions in
   * `adjudication.json` and one folder per reader, with `readings.json` and
   * `comparisons.json`.
   */
  readonly practiceFolder: string;
}

/** Makes the practice record of one pair from everything the pair wrote. */
async function checkPractice(
  input: CheckPracticeInput,
): Promise<PracticeRecord> {
  const { team, pairId, bar, practiceFolder } = input;
  const pair = team.readerPairs.find((item) => item.pairId === pairId);

  if (!pair) {
    throw new Error(`${pairId} is not in the team.`);
  }

  const pairFolder = join(practiceFolder, pairId);
  await checkRealFolder(practiceFolder);
  await checkRealFolder(pairFolder);
  const { cases } = await readContract({
    path: join(practiceSet, 'roster.json'),
    schema: PracticeRoster,
  });
  const families = await readCaseSet({
    casesFolder: join(practiceSet, 'cases'),
    keysFolder: join(practiceSet, 'answers'),
  });
  const keys = new Map(
    families.flatMap(({ defective, clean }) =>
      [defective, clean].map(({ key }) => [key.caseId, key]),
    ),
  );
  const [firstId, secondId] = pair.readerIds;
  const first = await readGradedSet(join(pairFolder, firstId));
  const second = await readGradedSet(join(pairFolder, secondId));
  const reference = await readGradedSet(join(practiceSet, 'reference'));
  const compareWithAnswers = (reader: GradedSet) =>
    compareReaders({
      against: 'reference',
      cases,
      keys,
      first: reader,
      second: reference,
    });
  const record: Omit<PracticeRecord, 'problems'> = {
    ...pair,
    bar,
    comparisons: [
      compareReaders({ against: 'reader', cases, keys, first, second }),
      compareWithAnswers(first),
      compareWithAnswers(second),
    ],
    adjudication: (await readdir(pairFolder)).includes('adjudication.json')
      ? await readContract({
          path: join(pairFolder, 'adjudication.json'),
          schema: Adjudication,
        })
      : null,
  };

  return { ...record, problems: listPracticeProblems({ ...record, team }) };
}

async function readGradedSet(folder: string) {
  await checkRealFolder(folder);

  return {
    readings: await readContract({
      path: join(folder, 'readings.json'),
      schema: zod.array(ClaimReading),
    }),
    comparisons: await readContract({
      path: join(folder, 'comparisons.json'),
      schema: zod.array(KeyComparison),
    }),
  };
}

export { checkPractice };

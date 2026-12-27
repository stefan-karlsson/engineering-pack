import { join } from 'node:path';
import * as zod from 'zod';
import { readCaseSet } from '../../src/cases/readCaseSet.ts';
import {
  Adjudication,
  ClaimReading,
  KeyComparison,
  PracticeRoster,
} from '../../src/contracts/gradingContracts.ts';
import { readContract } from '../../src/files/safeFiles.ts';
import type { GradedSet } from '../../src/grading/compareReaders.ts';
import { practiceFolder } from './createSealedSet.ts';

/** Reads the public practice set with its agreed answers. */
async function readPractice() {
  const { cases } = await readContract({
    path: join(practiceFolder, 'roster.json'),
    schema: PracticeRoster,
  });
  const families = await readCaseSet({
    casesFolder: join(practiceFolder, 'cases'),
    keysFolder: join(practiceFolder, 'answers'),
  });
  const reference: GradedSet = {
    readings: await readContract({
      path: join(practiceFolder, 'reference/readings.json'),
      schema: zod.array(ClaimReading),
    }),
    comparisons: await readContract({
      path: join(practiceFolder, 'reference/comparisons.json'),
      schema: zod.array(KeyComparison),
    }),
  };

  return {
    cases,
    families,
    reference,
    adjudication: await readContract({
      path: join(practiceFolder, 'reference/adjudication.json'),
      schema: Adjudication,
    }),
    keys: new Map(
      families.flatMap(({ defective, clean }) =>
        [defective, clean].map(({ key }) => [key.caseId, key]),
      ),
    ),
  };
}

/** Gives a grading to an invented reader who uses other words. */
function toReader(graded: GradedSet, readerId: string): GradedSet {
  return {
    readings: graded.readings.map((reading) => ({
      ...reading,
      readerId,
      usefulnessReason: `${readerId}: ${reading.usefulnessReason}`,
    })),
    comparisons: graded.comparisons.map((row) => ({ ...row, readerId })),
  };
}

export { readPractice, toReader };

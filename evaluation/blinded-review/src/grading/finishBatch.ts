import { checkBatchPlace } from '../batch/claimFolder.ts';
import {
  type BatchPlace,
  type OpenBatch,
  readRecordedResponses,
  toKeys,
} from '../batch/readBatch.ts';
import { withBatch } from '../batch/withBatch.ts';
import type { CaseFamily } from '../cases/readCaseSet.ts';
import type { CaseCounts } from '../contracts/caseContracts.ts';
import type { RosterCase } from '../contracts/gradingContracts.ts';
import { toRosterCase } from '../responses/toRosterCase.ts';
import { compareReaders } from './compareReaders.ts';
import { readAdjudication, readGradedSets } from './handIn.ts';
import { keepResults } from './keepResults.ts';
import { checkKeysAreOut } from './keyRelease.ts';
import type { GradedCase } from './storedPasses.ts';

/**
 * Checks the whole batch once more and shows the counts, the agreement of each
 * pair and the frozen condition and harness behind every response. Only the
 * seal and the counts can be shown to others.
 */
async function finishBatch(place: BatchPlace) {
  return withBatch(place, settleBatch);
}

/**
 * Keeps the people and their work in the batch, which only the curator has. A
 * caller cannot choose another place. Run it again after an interruption: it
 * writes the whole file, or finds that the same file is there.
 */
async function saveResults(place: BatchPlace) {
  return withBatch(place, async (open) => {
    const { batchFolder, batch } = open;
    const { version, practicePlace } = batch;
    await checkBatchPlace({ batchFolder, practicePlace });
    const { seal, counts, ...results } = await settleBatch(open);
    await keepResults({ batchFolder, version, results });

    return { seal, counts };
  });
}

async function settleBatch(open: OpenBatch) {
  const graded = await readGradedCases(open);
  const { batch, families } = open;
  const settled = await Promise.all(
    graded.map(async (gradedCase) => ({
      gradedCase,
      rosterCase: toRosterCase(gradedCase),
      sets: await readGradedSets(gradedCase),
      decisions: (await readAdjudication(gradedCase)).decisions,
    })),
  );
  const byPair = Map.groupBy(
    settled,
    ({ gradedCase }) => gradedCase.assignment.pairId,
  );
  const retired = batch.retired.map(({ familyId }) => familyId);

  return {
    seal: batch.seal,
    counts: countCases({
      retiredFamilies: retired.length,
      families: families.filter(({ familyId }) => !retired.includes(familyId)),
    }),
    retired: batch.retired,
    recusals: batch.laterRecusals.length,
    agreement: [...byPair].map(([pairId, cases]) => ({
      pairId,
      ...compareReaders({
        against: 'reader',
        keys: toKeys(open),
        cases: cases.map(({ rosterCase }): RosterCase => rosterCase),
        first: joinSets(cases.map(({ sets }) => sets.first)),
        second: joinSets(cases.map(({ sets }) => sets.second)),
      }),
    })),
    responses: settled.flatMap(({ gradedCase: { assignment }, decisions }) =>
      assignment.responses.flatMap(({ responseId, trialId }) =>
        batch.trials
          .filter((trial) => trial.trialId === trialId)
          .map(({ caseId, condition, harness }) => ({
            responseId,
            trialId,
            caseId,
            familyId: assignment.familyId,
            condition,
            harness,
            decisions: decisions.filter(({ item }) =>
              item.startsWith(`${responseId} `),
            ),
          })),
      ),
    ),
  };
}

type GradedSet = Awaited<ReturnType<typeof readGradedSets>>['first'];

function joinSets(sets: readonly GradedSet[]): GradedSet {
  return {
    readings: sets.flatMap(({ readings }) => readings),
    comparisons: sets.flatMap(({ comparisons }) => comparisons),
  };
}

/** Lists the cases that still count, once the keys are out. */
async function readGradedCases(open: OpenBatch) {
  const { batchFolder, batch } = open;
  await checkKeysAreOut(open);
  const { responses } = await readRecordedResponses({ batchFolder, open });

  return batch.assignments.map(
    (assignment): GradedCase => ({ batchFolder, open, assignment, responses }),
  );
}

interface CountCasesInput {
  readonly retiredFamilies: number;
  readonly families: readonly CaseFamily[];
}

/** Counts only the families that were graded to the end. */
function countCases(input: CountCasesInput): CaseCounts {
  const { retiredFamilies, families } = input;
  const keys = families.map(({ defective }) => defective.key);
  const countKeys = (field: 'language' | 'track', value: string) =>
    keys.filter((key) => key[field] === value).length;

  return {
    retiredFamilies,
    families: families.length,
    cases: families.length * 2,
    defectiveCases: families.length,
    cleanCases: families.length,
    familiesByLanguage: {
      typescript: countKeys('language', 'typescript'),
      csharp: countKeys('language', 'csharp'),
      python: countKeys('language', 'python'),
    },
    familiesByTrack: {
      domain: countKeys('track', 'domain'),
      code: countKeys('track', 'code'),
    },
  };
}

export { finishBatch, readGradedCases, saveResults };

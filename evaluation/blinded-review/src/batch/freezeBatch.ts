import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { CaseFolders } from '../cases/readCaseSet.ts';
import { checkSeal, readSealedSet } from '../cases/readSealedSet.ts';
import {
  type Batch,
  GradingTeam,
  KeptReceipts,
  type RunnerIndex,
  TrialPlan,
} from '../contracts/batchContracts.ts';
import { checkDisclosures } from '../files/checkDisclosures.ts';
import {
  checkSeparateFolders,
  checkUnused,
  readContract,
  toJsonFile,
  toRealPath,
  writeFolder,
} from '../files/safeFiles.ts';
import { checkTeamPractice } from '../practice/checkTeamPractice.ts';
import { readPracticeBar } from '../practice/readPracticeBar.ts';
import { checkBatch } from './checkBatch.ts';
import { checkTrialPlan } from './checkTrialPlan.ts';
import {
  checkOutsideHandOvers,
  claimFolder,
  placesName,
  recordPlace,
  toHandOverMark,
} from './claimFolder.ts';
import { createOpaqueId } from './createOpaqueId.ts';
import { drawAssignments } from './drawAssignments.ts';
import {
  keyWords,
  listCaseNames,
  listDefectNames,
  listKeyTexts,
  listReviewerNames,
} from './listSecrets.ts';
import { writeVersion } from './readBatch.ts';

/** Random draws that end uneven are thrown away and drawn again. */
const maximumDraws = 500;

interface FreezeBatchInput extends CaseFolders {
  readonly planFile: string;
  readonly teamFile: string;
  /** What every pair wrote in practice. See checkPractice.ts. */
  readonly practiceFolder: string;
  /** The keeper has the approved bar in it, and no batch yet. */
  readonly keptFile: string;
  /** Stays with the curator. */
  readonly batchFolder: string;
  /** Goes to the trial runner. */
  readonly runnerFolder: string;
}

/**
 * Fixes the plan, the team, the scope and every opaque name, and writes the
 * inputs for the runner. The digest it returns goes to somebody else at once.
 */
async function freezeBatch(input: FreezeBatchInput) {
  const { planFile, teamFile, practiceFolder, batchFolder, runnerFolder } =
    input;
  const { families, commitment } = await readSealedSet(input);
  const { seal } = commitment;
  const plan = await readContract({ path: planFile, schema: TrialPlan });
  const team = await readContract({ path: teamFile, schema: GradingTeam });
  checkSeal({ seal, records: { 'the trial plan': plan } });
  checkTrialPlan({ trials: plan.trials, families });
  const cases = families.flatMap(({ defective, clean }) => [defective, clean]);
  const kept = await readContract({
    path: input.keptFile,
    schema: KeptReceipts,
  });
  const { bar, digest } = await readPracticeBar(practiceFolder);

  if (digest !== kept.bar || kept.batch.length > 0) {
    throw new Error(
      'The keeper needs a receipt of the approved bar, and of no batch yet.',
    );
  }

  const practice = await checkTeamPractice({ practiceFolder, team, bar });
  const practicePlace = await toRealPath(practiceFolder);

  const trials = plan.trials.flatMap((trial) =>
    cases
      .filter(({ key }) => key.caseId === trial.caseId)
      .map(({ snapshot }) => ({
        ...trial,
        inputId: createOpaqueId('i'),
        snapshot,
      })),
  );
  const batch = drawBatch({
    families,
    batch: {
      version: 1,
      seal,
      revealingTerms: plan.revealingTerms,
      trials,
      team,
      bar: kept.bar,
      practice,
      practicePlace,
      assignments: [],
      laterRecusals: [],
      replaced: [],
      retired: [],
    },
  });
  const caseFiles = trials.flatMap(({ inputId, caseId }) =>
    cases
      .filter(({ key }) => key.caseId === caseId)
      .flatMap(({ files }) =>
        files.map((file) => ({
          ...file,
          path: `inputs/${inputId}/${file.path}`,
        })),
      ),
  );
  checkDisclosures({
    files: caseFiles.map(({ path, ...file }) => ({
      ...file,
      path: path.split('/').slice(2).join('/'),
    })),
    terms: [
      ...keyWords,
      'changes-requested',
      'no-blocking-findings',
      ...listCaseNames(families),
      ...listKeyTexts(families),
      ...listReviewerNames(batch),
    ],
    identifiers: listDefectNames(families),
  });
  checkDisclosures({
    files: [
      toJsonFile({ path: 'index.json', value: trials.map(toRunnerInput) }),
    ],
    terms: [...keyWords, ...listCaseNames(families)],
    identifiers: listDefectNames(families),
  });
  await checkSeparateFolders({
    folders: [
      input.casesFolder,
      input.keysFolder,
      practiceFolder,
      batchFolder,
      runnerFolder,
    ],
  });
  await Promise.all([batchFolder, runnerFolder].map(checkUnused));
  await Promise.all([batchFolder, runnerFolder].map(checkOutsideHandOvers));
  await mkdir(join(batchFolder, placesName), { recursive: true, mode: 0o700 });
  await recordPlace({ batchFolder, path: practicePlace });
  const { batchDigest } = await writeVersion({ batchFolder, batch });
  const index: RunnerIndex = {
    batchDigest,
    inputs: trials
      .map(toRunnerInput)
      .toSorted((left, right) => left.inputId.localeCompare(right.inputId)),
  };
  await writeFolder({
    folder: await claimFolder({
      ...input,
      practicePlace,
      folder: runnerFolder,
    }),
    files: [
      ...caseFiles,
      toJsonFile({ path: 'index.json', value: index }),
      toHandOverMark(),
    ],
  });

  return {
    batchDigest,
    batchFile: join(batchFolder, 'versions/1.json'),
    inputs: index.inputs.length,
  };
}

/** What the runner may know about a trial. It leaves the case out. */
function toRunnerInput(trial: Batch['trials'][number]) {
  const { caseId: _, ...known } = trial;

  return known;
}

interface DrawBatchInput {
  readonly families: Awaited<ReturnType<typeof readSealedSet>>['families'];
  readonly batch: Batch;
}

function drawBatch(input: DrawBatchInput): Batch {
  const { families, batch } = input;
  let problem: unknown;

  for (let draw = 0; draw < maximumDraws; draw += 1) {
    try {
      const drawn = {
        ...batch,
        assignments: [...drawAssignments({ ...batch, families })],
      };
      checkBatch({ batch: drawn, families });

      return drawn;
    } catch (error) {
      problem = error;
    }
  }

  throw new Error(
    'No allowed assignment was found. Add a reader pair or an adjudicator.',
    { cause: problem },
  );
}

export type { FreezeBatchInput };
export { drawBatch, freezeBatch };

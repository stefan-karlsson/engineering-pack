import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { freezeBatch } from '../../src/batch/freezeBatch.ts';
import { readBatch } from '../../src/batch/readBatch.ts';
import { readSealedSet } from '../../src/cases/readSealedSet.ts';
import type {
  Batch,
  GradingTeam,
  KeptReceipts,
  ResponseNotes,
  RunnerIndex,
  RunRecords,
  TrialPlan,
} from '../../src/contracts/batchContracts.ts';
import { toDigest } from '../../src/files/toDigest.ts';
import { recordResponses } from '../../src/responses/recordResponses.ts';
import { createSealedSet } from './createSealedSet.ts';
import { readPractice, toReader } from './readPractice.ts';

/** Invented identifiers. They stand for nobody. One pair and one judge cover. */
const team = {
  curatorId: 'curator-1',
  adjudicatorIds: ['adjudicator-1', 'adjudicator-2'],
  readerPairs: [
    { pairId: 'pair-1', readerIds: ['reader-1', 'reader-2'] },
    { pairId: 'pair-2', readerIds: ['reader-3', 'reader-4'] },
    { pairId: 'pair-3', readerIds: ['reader-5', 'reader-6'] },
  ],
  trialRunnerIds: ['runner-1'],
  skillAuthorIds: ['author-1'],
  recusals: [],
} satisfies GradingTeam;
const responseText = `Verdict: Changes requested

1. Major. The change leaves something out.

Checks: ran the tests, which passed.
`;
const practice = await readPractice();

const practiceBar = {
  approvedBy: 'owner-1',
  minimumShare: 0.8,
  minimumKappa: 0.6,
  kappaQuestions: ['standing', 'detection', 'severity', 'severity of findings'],
};

/** What a pair writes in practice when both match the agreed answers. */
async function writePractice(
  practiceFolder: string,
  pair: GradingTeam['readerPairs'][number],
) {
  const { reference, adjudication } = practice;
  const pairFolder = join(practiceFolder, pair.pairId);

  for (const readerId of pair.readerIds) {
    const graded = toReader(reference, readerId);
    const folder = join(pairFolder, readerId);
    await mkdir(folder, { recursive: true });
    await writeJson(join(folder, 'readings.json'), graded.readings);
    await writeJson(join(folder, 'comparisons.json'), graded.comparisons);
  }
  await writeJson(join(pairFolder, 'adjudication.json'), {
    ...adjudication,
    adjudicatorId: 'adjudicator-1',
  });
}

/** Everything a freeze reads. A test can change any part before it. */
async function createPlan(planTeam: GradingTeam = team) {
  const set = await createSealedSet();
  const { folder } = set;
  const { families, commitment } = await readSealedSet(set);
  const caseIds = families.flatMap(({ defective, clean }) => [
    defective.key.caseId,
    clean.key.caseId,
  ]);
  const plan: TrialPlan = {
    seal: commitment.seal,
    revealingTerms: ['Review Kit'],
    trials: ['stock', 'short-prompt'].flatMap((condition, group) =>
      caseIds.map((caseId, index) => ({
        trialId: `trial-${group * caseIds.length + index + 1}`,
        caseId,
        condition,
        harness: 'codex',
      })),
    ),
  };
  const places = {
    casesFolder: set.casesFolder,
    keysFolder: set.keysFolder,
    planFile: join(folder, 'plan.json'),
    teamFile: join(folder, 'team.json'),
    practiceFolder: join(folder, 'practice'),
    batchFolder: join(folder, 'batch'),
    runnerFolder: join(folder, 'runner'),
    keptFile: join(folder, 'kept.json'),
  };
  await mkdir(places.practiceFolder);
  await writeJson(places.planFile, plan);
  await writeJson(places.teamFile, planTeam);
  await writeJson(join(places.practiceFolder, 'bar.json'), practiceBar);

  for (const pair of planTeam.readerPairs) {
    await writePractice(places.practiceFolder, pair);
  }

  const kept: KeptReceipts = {
    bar: toDigest(JSON.stringify(practiceBar)),
    batch: [],
    first: {},
    second: {},
    adjudication: {},
  };
  /** The keeper writes down what others report. */
  const keep = (change: (receipts: KeptReceipts) => void) => {
    change(kept);

    return writeJson(places.keptFile, kept);
  };
  await keep(() => undefined);

  return { folder, families, plan, places, keep };
}

/** Freezes a batch and gives its digest to an invented keeper. */
async function createBatch(planTeam?: GradingTeam) {
  const planned = await createPlan(planTeam);
  const { places } = planned;
  const { batchDigest } = await freezeBatch(places);
  await planned.keep((kept) => {
    kept.batch.push(batchDigest);
  });

  return {
    ...planned,
    batchDigest,
    readCurrent: async (): Promise<Batch> => (await readBatch(places)).batch,
  };
}

/** What a runner hands back. A test can change any part. */
interface Returned {
  readonly records: RunRecords;
  readonly texts: Record<string, string>;
  readonly notes: ResponseNotes;
}

/** Invents what a runner would hand back for a frozen batch. */
async function createReturn(change?: (returned: Returned) => void) {
  const batch = await createBatch();
  const { folder, places, batchDigest, keep } = batch;
  const index: RunnerIndex = JSON.parse(
    await readFile(join(places.runnerFolder, 'index.json'), 'utf8'),
  );
  const returned: Returned = {
    records: {
      runnerId: 'runner-1',
      batchDigest,
      runs: index.inputs.map((input) => ({
        ...input,
        responseDigest: toDigest(responseText),
        observedChecks: [{ command: 'node --test', outcome: 'passed' }],
      })),
    },
    texts: Object.fromEntries(
      index.inputs.map(({ trialId }) => [trialId, responseText]),
    ),
    notes: [],
  };
  change?.(returned);
  const input = {
    ...places,
    runsFile: join(folder, 'runs.json'),
    responsesFolder: join(folder, 'responses'),
    notesFile: join(folder, 'notes.json'),
  };
  await writeJson(input.runsFile, returned.records);
  await writeJson(input.notesFile, returned.notes);
  await mkdir(input.responsesFolder);
  await Promise.all(
    Object.entries(returned.texts).map(([trialId, text]) =>
      writeFile(join(input.responsesFolder, `${trialId}.md`), text),
    ),
  );
  const runs = toDigest(await readFile(input.runsFile, 'utf8'));
  await keep((kept) => {
    kept.runs = runs;
  });

  return { ...batch, input };
}

/** Changes one response and what the runner says about it. */
function toChangedResponse(trialId: string, change: (text: string) => string) {
  return ({ records, texts }: Returned) => {
    const text = change(responseText);
    const run = records.runs.find((item) => item.trialId === trialId);

    if (!run) {
      throw new Error(`${trialId} has no run.`);
    }

    texts[trialId] = text;
    run.responseDigest = toDigest(text);
  };
}

/** Records the responses, so readers can start. */
async function createRecorded(change?: (returned: Returned) => void) {
  const returned = await createReturn(change);
  const { responsesDigest } = await recordResponses(returned.input);
  await returned.keep((kept) => {
    kept.responses = responsesDigest;
  });

  return returned;
}

async function writeJson(path: string, value: unknown) {
  await writeFile(path, JSON.stringify(value));
}

export {
  createBatch,
  createPlan,
  createRecorded,
  createReturn,
  practiceBar,
  responseText,
  team,
  toChangedResponse,
  writeJson,
  writePractice,
};

import { parseArgs } from 'node:util';
import { recusePerson, retireFamily } from './batch/changeBatch.ts';
import { freezeBatch } from './batch/freezeBatch.ts';
import { proveCases } from './cases/proveCases.ts';
import { readSealedSet } from './cases/readSealedSet.ts';
import { GradingTeam, Recusal } from './contracts/batchContracts.ts';
import { toSchemaFiles } from './contracts/toSchemaFiles.ts';
import { readContract, writeFolder } from './files/safeFiles.ts';
import { exportOpenQuestions } from './grading/exportOpenQuestions.ts';
import { saveResults } from './grading/finishBatch.ts';
import { handIn } from './grading/handIn.ts';
import { prepareRelease, releaseKeys } from './grading/keyRelease.ts';
import type { Pass } from './grading/storedPasses.ts';
import { checkPractice } from './practice/checkPractice.ts';
import { readPracticeBar } from './practice/readPracticeBar.ts';
import { exportReaderPackets } from './responses/exportReaderPackets.ts';
import { recordResponses } from './responses/recordResponses.ts';

const usage = `Commands:
  prove            <cases>
  seal             <cases>
  check-practice   --team <file> --pair <id> --practice <folder>
  freeze           <cases> --plan <file> --team <file> --practice <folder> --kept <file> --batch <new folder> --out <new folder>
  record-responses <batch> --runs <file> --responses <folder> [--notes <file>]
  export-readers   <batch> --out <new folder> [--new-since <version>]
  recuse           <batch> --recusal <file>
  retire-family    <batch> --family <id> --reason <text>
  hand-in          <batch> --pass <first|second|adjudication> --case <id> --person <id> --file <file>
  prepare-release  <batch>
  release-keys     <batch>
  export-questions <batch> --case <id> --out <new folder>
  finish           <batch>
  write-schemas    --out <new folder>

<cases> is --cases <folder> --keys <folder>
<batch> is <cases> --batch <folder> --kept <file>

finish keeps the private results in the batch, in private/. It takes no --out.
Everything that is printed is private. Only the seal and, after a review, the
counts can be shown to others.`;

const optionNames = [
  'batch',
  'case',
  'cases',
  'family',
  'file',
  'kept',
  'keys',
  'new-since',
  'notes',
  'out',
  'pair',
  'pass',
  'person',
  'plan',
  'practice',
  'reason',
  'recusal',
  'responses',
  'runs',
  'team',
] as const;
type OptionName = (typeof optionNames)[number];

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: Object.fromEntries(
    optionNames.map((name) => [name, { type: 'string' as const }]),
  ),
});

function findOption(name: OptionName) {
  const value = values[name];

  return typeof value === 'string' ? value : undefined;
}

function readOption(name: OptionName) {
  const value = findOption(name);

  if (!value) {
    throw new Error(`--${name} is missing.\n${usage}`);
  }

  return value;
}

function readCaseFolders() {
  return { casesFolder: readOption('cases'), keysFolder: readOption('keys') };
}

function readBatchPlace() {
  return {
    ...readCaseFolders(),
    batchFolder: readOption('batch'),
    keptFile: readOption('kept'),
  };
}

function isPass(name: string): name is Pass {
  return ['first', 'second', 'adjudication'].includes(name);
}

function readPass() {
  const pass = readOption('pass');

  if (!isPass(pass)) {
    throw new Error(`--pass cannot be ${pass}.\n${usage}`);
  }

  return pass;
}

async function runProve() {
  const proofs = await proveCases(readCaseFolders());

  if (proofs.some(({ isProven }) => !isProven)) {
    process.exitCode = 1;
  }

  return proofs;
}

async function runCheckPractice() {
  const practiceFolder = readOption('practice');
  const { bar } = await readPracticeBar(practiceFolder);
  const record = await checkPractice({
    team: await readContract({
      path: readOption('team'),
      schema: GradingTeam,
    }),
    pairId: readOption('pair'),
    practiceFolder,
    bar,
  });

  if (record.problems.length > 0) {
    process.exitCode = 1;
  }

  return record;
}

async function runFinish() {
  if (findOption('out') !== undefined) {
    throw new Error(
      'finish takes no --out. It keeps the private results in the batch.',
    );
  }

  return saveResults(readBatchPlace());
}

async function runWriteSchemas() {
  const files = toSchemaFiles().map(({ fileName, text }) => ({
    path: fileName,
    text,
    isExecutable: false,
  }));
  await writeFolder({ folder: readOption('out'), files });

  return files.map(({ path }) => path);
}

/** No command writes to Git. See src/git/createRepository.ts for that step. */
const commands: Readonly<Record<string, () => Promise<unknown>>> = {
  prove: runProve,
  seal: async () => (await readSealedSet(readCaseFolders())).commitment,
  'check-practice': runCheckPractice,
  freeze: () =>
    freezeBatch({
      ...readCaseFolders(),
      planFile: readOption('plan'),
      teamFile: readOption('team'),
      practiceFolder: readOption('practice'),
      keptFile: readOption('kept'),
      batchFolder: readOption('batch'),
      runnerFolder: readOption('out'),
    }),
  'record-responses': () =>
    recordResponses({
      ...readBatchPlace(),
      runsFile: readOption('runs'),
      responsesFolder: readOption('responses'),
      notesFile: findOption('notes'),
    }),
  'export-readers': () => {
    const newSince = findOption('new-since');

    return exportReaderPackets({
      ...readBatchPlace(),
      outFolder: readOption('out'),
      newSince: newSince === undefined ? undefined : Number(newSince),
    });
  },
  recuse: async () =>
    recusePerson({
      ...readBatchPlace(),
      recusal: await readContract({
        path: readOption('recusal'),
        schema: Recusal,
      }),
    }),
  'retire-family': () =>
    retireFamily({
      ...readBatchPlace(),
      familyId: readOption('family'),
      reason: readOption('reason'),
    }),
  'hand-in': () =>
    handIn({
      ...readBatchPlace(),
      pass: readPass(),
      readerCaseId: readOption('case'),
      personId: readOption('person'),
      file: readOption('file'),
    }),
  'prepare-release': () => prepareRelease(readBatchPlace()),
  'release-keys': () => releaseKeys(readBatchPlace()),
  'export-questions': () =>
    exportOpenQuestions({
      ...readBatchPlace(),
      readerCaseId: readOption('case'),
      outFolder: readOption('out'),
    }),
  finish: runFinish,
  'write-schemas': runWriteSchemas,
};

try {
  const runCommand = commands[positionals[0] ?? ''];

  if (!runCommand) {
    throw new Error(usage);
  }

  console.log(JSON.stringify(await runCommand(), null, 2));
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}

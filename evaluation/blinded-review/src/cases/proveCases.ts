import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { readTextFiles, writeFolder } from '../files/safeFiles.ts';
import {
  type CaseFamily,
  type CaseFolders,
  listHeadFiles,
  type ReviewCase,
  readCaseSet,
} from './readCaseSet.ts';
import {
  type CommandResult,
  createEnvironment,
  runCaseCommand,
} from './runCaseCommand.ts';
import {
  countPassedTests,
  oracleProject,
  toCaseCommands,
} from './toCaseCommands.ts';

/** What an oracle prints and how it exits. Both must agree. */
const oracleAnswers = {
  clean: { exitCode: 0, line: 'Oracle: every requirement holds' },
  defective: { exitCode: 3, line: 'Oracle: the planted defect is there' },
} as const;
const parallelFamilies = Math.min(3, availableParallelism());
const defaultTimeoutMs = 120_000;

interface ProveCasesInput extends CaseFolders {
  readonly timeoutMs?: number;
}

interface CaseProof {
  readonly caseId: string;
  readonly problems: readonly string[];
}

interface FamilyProof {
  readonly familyId: string;
  /** True only when both cases of the pair are proven. */
  readonly isProven: boolean;
  readonly cases: readonly CaseProof[];
}

/**
 * Runs each case instead of trusting its key. The tests that come with a change
 * must run and pass in both cases. The oracle must see the planted defect in
 * the defective case only.
 */
async function proveCases(
  input: ProveCasesInput,
): Promise<readonly FamilyProof[]> {
  const waiting = [...(await readCaseSet(input))];
  const proofs: FamilyProof[] = [];
  await Promise.all(
    Array.from({ length: parallelFamilies }, async () => {
      for (let family = waiting.shift(); family; family = waiting.shift()) {
        proofs.push(await proveFamily({ ...input, family }));
      }
    }),
  );

  return proofs.toSorted((left, right) =>
    left.familyId.localeCompare(right.familyId),
  );
}

interface ProveFamilyInput extends ProveCasesInput {
  readonly family: CaseFamily;
}

async function proveFamily(input: ProveFamilyInput): Promise<FamilyProof> {
  const { family } = input;
  const cases = await Promise.all([
    proveCase({ ...input, reviewCase: family.defective, side: 'defective' }),
    proveCase({ ...input, reviewCase: family.clean, side: 'clean' }),
  ]);

  return {
    familyId: family.familyId,
    isProven: cases.every(({ problems }) => problems.length === 0),
    cases,
  };
}

interface ProveCaseInput extends ProveCasesInput {
  readonly reviewCase: ReviewCase;
  readonly side: keyof typeof oracleAnswers;
}

async function proveCase(input: ProveCaseInput): Promise<CaseProof> {
  const { keysFolder, reviewCase, side } = input;
  const { caseId, familyId, language } = reviewCase.key;
  const timeoutMs = input.timeoutMs ?? defaultTimeoutMs;
  const work = await mkdtemp(join(tmpdir(), 'case-'));

  try {
    const headFolder = join(work, 'head');
    const oracleFolder = join(work, 'oracle');
    await writeFolder({
      folder: headFolder,
      files: listHeadFiles({ reviewCase }),
    });
    await writeFolder({
      folder: oracleFolder,
      files: await readTextFiles(join(keysFolder, 'oracles', familyId)),
    });

    if (language === 'csharp') {
      await writeFile(join(oracleFolder, 'oracle.csproj'), oracleProject);
    }

    const environment = await createEnvironment(work);
    const commands = toCaseCommands({ language, headFolder, oracleFolder });
    const [tests, oracle] = await Promise.all([
      runCaseCommand({ command: commands.tests, environment, timeoutMs }),
      runCaseCommand({ command: commands.oracle, environment, timeoutMs }),
    ]);

    return {
      caseId,
      problems: [
        ...listTestProblems({ language, result: tests }),
        ...listOracleProblems({ side, result: oracle }),
      ],
    };
  } finally {
    await rm(work, { recursive: true, force: true, maxRetries: 3 });
  }
}

interface TestResult {
  readonly language: ReviewCase['key']['language'];
  readonly result: CommandResult;
}

function listTestProblems(input: TestResult) {
  const { language, result } = input;

  if (result.kind !== 'exited' || result.exitCode !== 0) {
    return [`The tests ${showEnd(result)}`];
  }

  return countPassedTests({ language, output: result.output }) > 0
    ? []
    : ['No test ran.'];
}

interface OracleResult {
  readonly side: keyof typeof oracleAnswers;
  readonly result: CommandResult;
}

function listOracleProblems(input: OracleResult) {
  const { side, result } = input;
  const { exitCode, line } = oracleAnswers[side];
  const isExpected =
    result.kind === 'exited' &&
    result.exitCode === exitCode &&
    result.output.trimEnd().split(/\r?\n/).at(-1) === line;

  return isExpected
    ? []
    : [`The oracle should end with "${line}". It ${showEnd(result)}`];
}

function showEnd(result: CommandResult) {
  const end = {
    exited: `exited with ${'exitCode' in result ? result.exitCode : null}.`,
    'timed-out': 'ran out of time.',
    'not-started': 'did not start.',
  }[result.kind];

  return `${end} ${result.output.trim().slice(-2000)}`.trim();
}

export type { FamilyProof };
export { proveCases };

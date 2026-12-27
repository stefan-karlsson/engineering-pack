import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { CaseKey } from '../contracts/caseContracts.ts';
import type { CaseCommand } from './runCaseCommand.ts';

interface CaseCommandsInput {
  readonly language: CaseKey['language'];
  readonly headFolder: string;
  readonly oracleFolder: string;
}

interface CaseCommands {
  /** The tests that come with the change. */
  readonly tests: CaseCommand;
  readonly oracle: CaseCommand;
}

const reporter = pathToFileURL(
  join(import.meta.dirname, 'reportPassedTests.ts'),
).href;
const quietBuild = ['--verbosity', 'quiet', '--nologo'];

function toCaseCommands(input: CaseCommandsInput): CaseCommands {
  const { language, headFolder, oracleFolder } = input;

  switch (language) {
    case 'typescript':
      return {
        tests: {
          file: process.execPath,
          args: ['--test', `--test-reporter=${reporter}`],
          folder: headFolder,
        },
        oracle: {
          file: process.execPath,
          args: [join(oracleFolder, 'oracle.ts'), headFolder],
          folder: oracleFolder,
        },
      };
    case 'python':
      return {
        tests: {
          file: 'python3',
          args: ['-B', '-m', 'unittest', 'discover', '-s', 'tests', '-t', '.'],
          folder: headFolder,
        },
        oracle: {
          file: 'python3',
          args: ['-B', join(oracleFolder, 'oracle.py'), headFolder],
          folder: oracleFolder,
        },
      };
    case 'csharp':
      return {
        tests: {
          file: 'dotnet',
          args: ['run', '--project', 'tests', ...quietBuild],
          folder: headFolder,
        },
        oracle: {
          file: 'dotnet',
          args: ['run', '--project', oracleFolder, ...quietBuild],
          folder: oracleFolder,
        },
      };
    default:
      return language satisfies never;
  }
}

interface TestOutput {
  readonly language: CaseKey['language'];
  readonly output: string;
}

/** Counts the tests that ran and passed. A skipped test does not count. */
function countPassedTests(input: TestOutput) {
  const { language, output } = input;

  switch (language) {
    case 'typescript':
      return findCount(output, /^Tests passed: (?<count>\d+)$/m);
    case 'python':
      return (
        findCount(output, /^Ran (?<count>\d+) tests? in /m) -
        findCount(output, /^OK \(.*skipped=(?<count>\d+)/m)
      );
    case 'csharp':
      return findCount(output, /^Checks passed: (?<count>\d+)\r?$/m);
    default:
      return language satisfies never;
  }
}

function findCount(output: string, pattern: RegExp) {
  return Number(pattern.exec(output)?.groups?.count ?? 0);
}

/** Lets a C# oracle compile the source of the change it checks. */
const oracleProject = `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>net10.0</TargetFramework>
    <Nullable>enable</Nullable>
    <ImplicitUsings>enable</ImplicitUsings>
  </PropertyGroup>
  <ItemGroup>
    <Compile Include="../head/src/**/*.cs" />
  </ItemGroup>
</Project>
`;

export { countPassedTests, oracleProject, toCaseCommands };

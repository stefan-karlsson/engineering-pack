import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

interface CaseCommand {
  readonly file: string;
  readonly args: readonly string[];
  readonly folder: string;
}

interface RunCaseCommandInput {
  readonly command: CaseCommand;
  readonly environment: Readonly<Record<string, string>>;
  readonly timeoutMs: number;
}

/** How a command ended. Only an exit has an exit code. */
type CommandResult =
  | {
      readonly kind: 'exited';
      readonly exitCode: number | null;
      readonly output: string;
    }
  | {
      readonly kind: 'timed-out' | 'not-started';
      readonly output: string;
    };

/**
 * Runs a command in its own process group. A command that runs out of time is
 * killed with its children and never counts as an exit, whatever its code.
 */
function runCaseCommand(input: RunCaseCommandInput): Promise<CommandResult> {
  const { command, environment, timeoutMs } = input;
  const { promise, resolve } = Promise.withResolvers<CommandResult>();
  const chunks: string[] = [];
  const child = spawn(command.file, command.args, {
    cwd: command.folder,
    env: environment,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const timer = setTimeout(() => {
    resolve({ kind: 'timed-out', output: chunks.join('') });
    killGroup(child.pid);
  }, timeoutMs);
  child.stdout.on('data', (chunk) => chunks.push(String(chunk)));
  child.stderr.on('data', (chunk) => chunks.push(String(chunk)));
  child.on('error', (error) => {
    clearTimeout(timer);
    resolve({ kind: 'not-started', output: error.message });
  });
  child.on('close', (exitCode) => {
    clearTimeout(timer);
    resolve({ kind: 'exited', exitCode, output: chunks.join('') });
  });

  return promise;
}

function killGroup(processId: number | undefined) {
  if (processId === undefined) {
    return;
  }

  try {
    process.kill(-processId, 'SIGKILL');
  } catch {
    // The group ended between the timeout and the kill.
  }
}

/**
 * Makes an environment that holds nothing from the caller except where the
 * language tools are. Homes and caches are new, and .NET has no package feed.
 */
async function createEnvironment(workFolder: string) {
  const home = join(workFolder, 'home');
  const temporary = join(workFolder, 'tmp');
  await mkdir(home);
  await mkdir(temporary);
  await writeFile(
    join(workFolder, 'NuGet.Config'),
    '<configuration><packageSources><clear /></packageSources></configuration>\n',
  );
  const { PATH, DOTNET_ROOT } = process.env;

  return {
    ...(PATH && { PATH }),
    ...(DOTNET_ROOT && { DOTNET_ROOT }),
    HOME: home,
    TMPDIR: temporary,
    LANG: 'C.UTF-8',
    DOTNET_CLI_HOME: home,
    DOTNET_CLI_TELEMETRY_OPTOUT: '1',
    DOTNET_GENERATE_ASPNET_CERTIFICATE: 'false',
    DOTNET_NOLOGO: '1',
    MSBUILDDISABLENODEREUSE: '1',
    NUGET_PACKAGES: join(home, 'packages'),
    UseSharedCompilation: 'false',
  };
}

export type { CaseCommand, CommandResult };
export { createEnvironment, runCaseCommand };

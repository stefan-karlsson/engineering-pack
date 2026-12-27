import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { offlineSuites } from './offlineSuites.ts';
import { toTool } from './toTool.ts';

const packageFolder = join(import.meta.dirname, '..');
/** What each lane runs. A lane looks up its own tools, and only when it runs. */
const lanes = {
  offline: () => [
    [
      toTool({ packageName: '@biomejs/biome', file: 'bin/biome' }),
      'check',
      '--config-path=biome.json',
      '--error-on-warnings',
      '.',
    ],
    [toTool({ packageName: 'typescript', file: 'bin/tsc' }), '--noEmit'],
    ['--test', ...offlineSuites],
  ],
  cases: () => [
    [
      'src/main.ts',
      'prove',
      '--cases',
      'calibration/cases',
      '--keys',
      'calibration/answers',
    ],
  ],
};

/**
 * Makes a new home and a `git` that always fails, so a check that starts to
 * write to Git breaks at once. Nothing else comes from the caller's environment.
 */
function createEnvironment(folder: string) {
  const tools = join(folder, 'tools');
  const home = join(folder, 'home');
  const temporary = join(folder, 'tmp');

  for (const path of [tools, home, temporary]) {
    mkdirSync(path);
  }

  writeFileSync(
    join(tools, 'git'),
    '#!/bin/sh\necho "The offline checks may not run git." >&2\nexit 97\n',
    { mode: 0o700 },
  );
  const { PATH, DOTNET_ROOT } = process.env;

  return {
    PATH: `${tools}${delimiter}${PATH}`,
    HOME: home,
    TMPDIR: temporary,
    LANG: 'C.UTF-8',
    ...(DOTNET_ROOT && { DOTNET_ROOT }),
  };
}

function runLane(lane: keyof typeof lanes) {
  const folder = mkdtempSync(join(tmpdir(), 'blinded-review-check-'));

  try {
    const env = createEnvironment(folder);

    return lanes[lane]().every((args) => {
      const { status } = spawnSync(process.execPath, args, {
        cwd: packageFolder,
        env,
        stdio: 'inherit',
      });

      return status === 0;
    });
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

const lane = process.argv[2];

if (lane !== 'offline' && lane !== 'cases') {
  console.error(
    'Use: node evaluation/blinded-review/checks/run.ts <offline|cases>',
  );
  process.exitCode = 1;
} else {
  try {
    process.exitCode = runLane(lane) ? 0 : 1;
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}

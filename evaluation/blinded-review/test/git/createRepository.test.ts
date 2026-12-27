import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';
import { createRepository } from '../../src/git/createRepository.ts';
import { createScratch } from '../support/createScratch.ts';
import { practiceFolder } from '../support/createSealedSet.ts';

function runGit(folder: string, args: readonly string[]) {
  return execFileSync('git', ['-C', folder, ...args], { encoding: 'utf8' });
}

test('turns an input into two commits, the same every time', async () => {
  const scratch = await createScratch();
  const [first, second] = ['first', 'second'].map((name) =>
    join(scratch, name),
  );
  assert.ok(first && second);
  const inputFolder = join(practiceFolder, 'cases/loan-2');
  const commits = await createRepository({ inputFolder, outFolder: first });
  const range = `${commits.base}..${commits.head}`;

  assert.deepEqual(
    runGit(first, ['diff', '--name-only', range]).trim().split('\n'),
    [
      'src/Loan.cs',
      'src/RenewalDesk.cs',
      'src/RenewalResult.cs',
      'tests/Program.cs',
    ],
  );
  assert.equal(runGit(first, ['status', '--porcelain']), '');
  assert.deepEqual(
    await createRepository({ inputFolder, outFolder: second }),
    commits,
  );
});

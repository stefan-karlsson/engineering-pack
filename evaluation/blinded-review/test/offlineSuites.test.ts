import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { offlineSuites } from '../checks/offlineSuites.ts';

const packageFolder = join(import.meta.dirname, '..');

test('the offline check runs every suite except the one that writes to Git', async () => {
  const names = await readdir(join(packageFolder, 'test'));

  assert.deepEqual(
    names
      .filter((name) => name.endsWith('.test.ts'))
      .map((name) => `test/${name}`)
      .toSorted(),
    offlineSuites,
  );
});

test('no offline suite or command imports the code that writes to Git', async () => {
  const names = await readdir(packageFolder, { recursive: true });
  const files = names.filter(
    (name) =>
      /^(src|test|checks)\/.*\.ts$/.test(name) && !name.includes('/git/'),
  );
  const texts = await Promise.all(
    files.map((name) => readFile(join(packageFolder, name), 'utf8')),
  );
  const importing = files.filter((_, index) =>
    /from '.*\/git\//.test(texts[index] ?? ''),
  );

  assert.deepEqual(importing, []);
});

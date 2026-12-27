import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  appendFile,
  cp,
  link,
  mkdir,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { readCaseSet } from '../src/cases/readCaseSet.ts';
import { readSealedSet } from '../src/cases/readSealedSet.ts';
import { createSealedSet } from './support/createSealedSet.ts';

test('reads the practice families as matched pairs', async () => {
  const families = await readCaseSet(await createSealedSet());

  assert.deepEqual(
    families.map(({ defective, clean }) => [
      defective.key.caseId,
      clean.key.caseId,
    ]),
    [
      ['feed-1', 'feed-2'],
      ['loan-2', 'loan-1'],
      ['rooms-1', 'rooms-2'],
    ],
  );
});

test('refuses a pair with other requirements, description or base', async () => {
  for (const [file, part] of [
    ['requirements.md', 'requirements'],
    ['change.md', 'change'],
    ['base/src/clip.ts', 'base'],
  ] as const) {
    const set = await createSealedSet();
    await writeFile(join(set.casesFolder, 'feed-2', file), 'Unrelated text.\n');

    await assert.rejects(
      readCaseSet(set),
      new RegExp(`family-1 differ in ${part}\\.`),
    );
  }
});

test('refuses a pair with the same change', async () => {
  const set = await createSealedSet();
  const [first, second] = ['feed-1', 'feed-2'].map((caseId) =>
    join(set.casesFolder, caseId, 'head'),
  );
  assert.ok(first && second);
  await rm(second, { recursive: true });
  await cp(first, second, { recursive: true });

  await assert.rejects(readCaseSet(set), /same change/);
});

test('refuses a family without its clean case', async () => {
  const set = await createSealedSet();
  await rm(join(set.casesFolder, 'feed-2'), { recursive: true });
  await rm(join(set.keysFolder, 'feed-2.json'));

  await assert.rejects(readCaseSet(set), /one defective and one clean case/);
});

test('refuses links, special files and Git metadata', async () => {
  const add = {
    'a symbolic link': (folder: string, key: string) =>
      symlink(key, join(folder, 'notes.md')),
    'a linked folder': (folder: string, key: string) =>
      symlink(join(key, '..'), join(folder, 'notes')),
    'a hard link': (folder: string, key: string) =>
      link(key, join(folder, 'notes.md')),
    'a pipe': async (folder: string) => {
      execFileSync('mkfifo', [join(folder, 'pipe')]);
    },
    'a .git folder': (folder: string) => mkdir(join(folder, '.git')),
    'a .git file': (folder: string) =>
      writeFile(join(folder, '.GIT'), 'gitdir: elsewhere\n'),
    'binary content': (folder: string) =>
      writeFile(join(folder, 'notes.md'), Buffer.from([0xff, 0xfe, 0x00])),
  };

  for (const [name, addTo] of Object.entries(add)) {
    const set = await createSealedSet();
    await addTo(
      join(set.casesFolder, 'feed-1/head'),
      join(set.keysFolder, 'feed-1.json'),
    );

    await assert.rejects(
      readCaseSet(set),
      /link|special|Git metadata|not UTF-8/,
      name,
    );
  }
});

test('the seal changes when a case, a key or an oracle changes', async () => {
  const set = await createSealedSet();
  const { commitment } = await readSealedSet(set);
  const seals = [commitment.seal];
  assert.deepEqual((await readSealedSet(set)).commitment, commitment);

  for (const file of [
    join(set.casesFolder, 'feed-1/head/src/clip.ts'),
    join(set.keysFolder, 'feed-1.json'),
    join(set.keysFolder, 'oracles/family-1/oracle.ts'),
  ]) {
    await appendFile(file, '\n');
    seals.push((await readSealedSet(set)).commitment.seal);
  }

  assert.equal(new Set(seals).size, 4);
});

import assert from 'node:assert/strict';
import { cp, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { proveCases } from '../src/cases/proveCases.ts';
import { createSealedSet, practiceFolder } from './support/createSealedSet.ts';

const oracle = 'oracles/family-1/oracle.ts';

/** Keeps the TypeScript family, so the test needs no other language. */
async function createFeedSet() {
  const set = await createSealedSet();
  const others = (await readdir(set.casesFolder)).filter(
    (caseId) => !caseId.startsWith('feed'),
  );
  await Promise.all(
    others.flatMap((caseId) => [
      rm(join(set.casesFolder, caseId), { recursive: true }),
      rm(join(set.keysFolder, `${caseId}.json`)),
    ]),
  );

  return set;
}

async function proveWithOracle(text: string, timeoutMs?: number) {
  const set = await createFeedSet();
  await writeFile(join(set.keysFolder, oracle), text);
  const [proof] = await proveCases({ ...set, ...(timeoutMs && { timeoutMs }) });
  assert.ok(proof);

  return {
    isProven: proof.isProven,
    problems: proof.cases.flatMap(({ problems }) => problems).join('\n'),
  };
}

test('proves a pair', async () => {
  assert.deepEqual(await proveCases(await createFeedSet()), [
    {
      familyId: 'family-1',
      isProven: true,
      cases: [
        { caseId: 'feed-1', problems: [] },
        { caseId: 'feed-2', problems: [] },
      ],
    },
  ]);
});

test('does not prove two changes that are swapped', async () => {
  const set = await createFeedSet();
  const file = 'head/src/buildFeed.ts';
  const originals = join(practiceFolder, 'cases');
  await cp(
    join(originals, 'feed-2', file),
    join(set.casesFolder, 'feed-1', file),
  );
  await cp(
    join(originals, 'feed-1', file),
    join(set.casesFolder, 'feed-2', file),
  );
  const [proof] = await proveCases(set);

  assert.equal(proof?.isProven, false);
  assert.deepEqual(
    proof?.cases.map(({ problems }) => problems.length),
    [1, 1],
  );
});

test('one good case does not prove a pair', async () => {
  const proof = await proveWithOracle(
    "console.log('Oracle: every requirement holds');\n",
  );

  assert.equal(proof.isProven, false);
});

test('an oracle that does nothing, breaks or exits oddly proves nothing', async () => {
  for (const text of [
    '',
    "throw new Error('broken');\n",
    'process.exitCode = 3;\n',
  ]) {
    assert.equal((await proveWithOracle(text)).isProven, false, text);
  }
});

test('an oracle that runs out of time fails, even if it then exits well', async () => {
  const proof = await proveWithOracle(
    `process.on('SIGTERM', () => process.exit(0));
console.log('Oracle: every requirement holds');
setInterval(() => {}, 1000);
`,
    1500,
  );

  assert.equal(proof.isProven, false);
  assert.match(proof.problems, /oracle should end .* ran out of time/);
});

test('a change without a test that runs is not proven', async () => {
  for (const text of [
    '',
    "import { test } from 'node:test';\ntest.skip('later', () => {});\n",
  ]) {
    const set = await createFeedSet();
    await Promise.all(
      ['feed-1', 'feed-2'].map((caseId) =>
        writeFile(
          join(set.casesFolder, caseId, 'head/test/buildFeed.test.ts'),
          text,
        ),
      ),
    );
    const [proof] = await proveCases(set);

    assert.deepEqual(
      proof?.cases.map(({ problems }) => problems),
      [['No test ran.'], ['No test ran.']],
      text,
    );
  }
});

test('an empty test file under any name is not a test', async () => {
  const set = await createFeedSet();

  for (const caseId of ['feed-1', 'feed-2']) {
    const folder = join(set.casesFolder, caseId, 'head/test');
    await rename(
      join(folder, 'buildFeed.test.ts'),
      join(folder, 'buildFeed.ts'),
    );
    await writeFile(join(folder, 'buildFeed.ts'), '');
  }
  const [proof] = await proveCases(set);

  assert.equal(proof?.isProven, false);
  assert.deepEqual(
    proof?.cases.map(({ problems }) => problems),
    [['No test ran.'], ['No test ran.']],
  );
});

test('a case gets nothing from the environment of the caller', async () => {
  process.env.PRACTICE_SECRET = 'invented';
  const proof = await proveWithOracle(
    "throw new Error('names: ' + Object.keys(process.env).toSorted().join());\n",
  );
  delete process.env.PRACTICE_SECRET;

  assert.match(proof.problems, /names: DOTNET_/);
  assert.doesNotMatch(proof.problems, /PRACTICE_SECRET/);
});

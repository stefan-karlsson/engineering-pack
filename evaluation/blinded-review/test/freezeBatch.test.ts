import assert from 'node:assert/strict';
import {
  appendFile,
  chmod,
  cp,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { freezeBatch } from '../src/batch/freezeBatch.ts';
import { readBatch } from '../src/batch/readBatch.ts';
import { readSealedSet } from '../src/cases/readSealedSet.ts';
import type { RunnerIndex } from '../src/contracts/batchContracts.ts';
import type { ClaimReading } from '../src/contracts/gradingContracts.ts';
import { readTextFiles } from '../src/files/safeFiles.ts';
import { toDigest } from '../src/files/toDigest.ts';
import {
  createBatch,
  createPlan,
  practiceBar,
  team,
  writeJson,
} from './support/createBatch.ts';
import { hookFiles } from './support/hookFiles.ts';

/** Changes both cases of a family, so the pair still matches. */
async function appendToPair(casesFolder: string, file: string, text: string) {
  await Promise.all(
    ['feed-1', 'feed-2'].map((caseId) =>
      appendFile(join(casesFolder, caseId, file), text),
    ),
  );
}

test('gives the two cases of a family to separate pairs, evenly', async () => {
  const { families, readCurrent } = await createBatch({
    ...team,
    readerPairs: team.readerPairs.slice(0, 2),
  });
  const { assignments } = await readCurrent();
  const pairOf = new Map(
    assignments.map(({ caseId, pairId }) => [caseId, pairId]),
  );
  const defects = families.filter(
    ({ defective }) => pairOf.get(defective.key.caseId) === 'pair-1',
  );

  assert.equal(pairOf.size, 6);
  assert.equal(
    families.every(
      ({ defective, clean }) =>
        pairOf.get(defective.key.caseId) !== pairOf.get(clean.key.caseId),
    ),
    true,
  );
  assert.equal([1, 2].includes(defects.length), true);
});

test('the runner gets one input per trial and no case, key or response name', async () => {
  const { places, readCurrent } = await createBatch();
  const batch = await readCurrent();
  const files = await readTextFiles(places.runnerFolder);
  const index: RunnerIndex = JSON.parse(
    await readFile(join(places.runnerFolder, 'index.json'), 'utf8'),
  );
  const [first] = index.inputs;
  assert.ok(first);

  assert.equal(index.inputs.length, 12);
  assert.deepEqual(
    index.inputs.map(({ trialId }) => trialId).toSorted(),
    batch.trials.map(({ trialId }) => trialId).toSorted(),
  );
  assert.doesNotMatch(
    files.map(({ path, text }) => `${path}\n${text}`).join('\n'),
    /feed-[12]|loan-[12]|rooms-[12]|family-\d|expectedVerdict|"[cr]-[0-9a-f]/,
  );
  assert.deepEqual(
    (
      await readdir(join(places.runnerFolder, 'inputs', first.inputId))
    ).toSorted(),
    ['base', 'change.md', 'head', 'requirements.md'],
  );
  assert.equal((await stat(places.batchFolder)).mode & 0o077, 0);
});

test('refuses text from any key and any trial name in an input', async () => {
  for (const [file, text] of [
    ['change.md', 'The muted filter runs on\nthe other clips only.\n'],
    ['change.md', '{ "expectedVerdict": "changes-requested" }\n'],
    ['change.md', 'The new due date should count from today.\n'],
    ['requirements.md', 'See loan_ignores_reservation.\n'],
    ['requirements.md', 'Compare with rooms-2.\n'],
    ['requirements.md', '\ntrial-1\n'],
    ['base/feed-shows-muted-pinned.md', 'Notes.\n'],
  ] as const) {
    const { places, plan } = await createPlan();
    await appendToPair(places.casesFolder, file, text);
    const { commitment } = await readSealedSet(places);
    await writeJson(places.planFile, { ...plan, seal: commitment.seal });

    await assert.rejects(
      freezeBatch(places),
      /give something away/,
      `${file}: ${text}`,
    );
    await assert.rejects(stat(places.runnerFolder), { code: 'ENOENT' });
    await assert.rejects(stat(places.batchFolder), { code: 'ENOENT' });
  }
});

test('refuses a plan that leaves out a family, a side or a repeat', async () => {
  const { places, plan } = await createPlan();
  const [first, ...rest] = plan.trials;
  assert.ok(first);

  for (const trials of [
    plan.trials.filter(({ caseId }) => caseId.startsWith('feed')),
    rest,
    [...plan.trials, { ...first, trialId: 'trial-13' }],
  ]) {
    await writeJson(places.planFile, { ...plan, trials });
    await assert.rejects(freezeBatch(places), /every case of the set/);
  }
  await writeJson(places.planFile, {
    ...plan,
    trials: [...plan.trials, { ...first, trialId: 'trial-13', caseId: 'x' }],
  });
  await assert.rejects(freezeBatch(places), /not in the set/);
});

test('refuses a set that changed after the plan and an output inside the keys', async () => {
  const { places } = await createPlan();
  await assert.rejects(
    freezeBatch({ ...places, runnerFolder: join(places.keysFolder, 'out') }),
    /must be outside/,
  );
  await appendToPair(places.casesFolder, 'requirements.md', '\n');

  await assert.rejects(freezeBatch(places), /another set of cases/);
});

test('refuses a linked case, key or practice folder', async () => {
  for (const name of ['casesFolder', 'keysFolder', 'practiceFolder'] as const) {
    const { places, folder } = await createPlan();
    const elsewhere = join(folder, 'elsewhere');
    await rename(places[name], elsewhere);
    await symlink(elsewhere, places[name]);

    await assert.rejects(freezeBatch(places), /is a link/, name);
    await assert.rejects(
      freezeBatch({ ...places, [name]: `${places[name]}/` }),
      /is a link/,
      `${name} with a slash`,
    );
  }
});

test('the practice of every pair is graded again from what they wrote', async () => {
  const { places, folder } = await createPlan();
  const pairFolder = join(places.practiceFolder, 'pair-3');
  const readings = join(pairFolder, 'reader-5/readings.json');
  const comparisons = join(pairFolder, 'reader-6/comparisons.json');
  const decisions = join(pairFolder, 'adjudication.json');
  const change = async (file: string, edit: (value: never) => unknown) => {
    const text = await readFile(file, 'utf8');
    await writeJson(file, edit(JSON.parse(text) as never));

    return text;
  };

  for (const [file, edit, reason] of [
    [readings, (rows: object[]) => rows.slice(0, 4), /exactly one reading/],
    [comparisons, (rows: object[]) => rows.slice(0, 4), /compar/],
    [
      decisions,
      (value: object) => ({ ...value, decisions: [] }),
      /Every open question/,
    ],
    [
      decisions,
      (value: object) => ({ ...value, adjudicatorId: 'judge-9' }),
      /adjudicator of the team/,
    ],
  ] as const) {
    const text = await change(file, edit);
    await assert.rejects(freezeBatch(places), reason);
    await writeFile(file, text);
  }
  await rename(decisions, join(places.practiceFolder, 'away.json'));
  await assert.rejects(freezeBatch(places), /no decisions/);
  await rename(join(places.practiceFolder, 'away.json'), decisions);
  await rename(pairFolder, join(places.practiceFolder, 'away'));
  await assert.rejects(freezeBatch(places), { code: 'ENOENT' });
  await rename(join(places.practiceFolder, 'away'), pairFolder);

  const otherReader = join(places.practiceFolder, 'pair-2/reader-3');
  await rename(join(pairFolder, 'reader-5'), join(folder, 'reader-5'));
  await cp(otherReader, join(pairFolder, 'reader-5'), { recursive: true });
  await assert.rejects(freezeBatch(places), /of other people/);
  await rm(join(pairFolder, 'reader-5'), { recursive: true });
  await rename(join(folder, 'reader-5'), join(pairFolder, 'reader-5'));

  await freezeBatch(places);
});

test('a freeze needs the approved bar that the keeper has, and no batch yet', async () => {
  const { places, keep } = await createPlan();
  const file = join(places.practiceFolder, 'bar.json');

  await writeJson(file, { ...practiceBar, minimumShare: 0.7 });
  await assert.rejects(freezeBatch(places), /receipt of the approved bar/);

  const unapproved = { ...practiceBar, approvedBy: null };
  await writeJson(file, unapproved);
  await keep((kept) => {
    kept.bar = toDigest(JSON.stringify(unapproved));
  });
  await assert.rejects(freezeBatch(places), /Nobody has approved/);
  await keep((kept) => {
    kept.bar = toDigest(JSON.stringify(practiceBar));
  });
  await writeJson(file, practiceBar);
  await freezeBatch(places);
  await keep((kept) => {
    kept.batch.push(kept.bar);
  });
  await assert.rejects(
    freezeBatch({ ...places, batchFolder: `${places.batchFolder}-2` }),
    /no batch yet/,
  );
});

test('a bar that is swapped while a batch is frozen changes nothing', async () => {
  const { places, keep } = await createPlan();
  const barFile = join(places.practiceFolder, 'bar.json');
  const readingsFile = join(
    places.practiceFolder,
    'pair-1/reader-1/readings.json',
  );
  const strict = { ...practiceBar, minimumShare: 1 };
  const texts = {
    strict: JSON.stringify(strict),
    lenient: JSON.stringify(practiceBar),
  };
  const readings: ClaimReading[] = JSON.parse(
    await readFile(readingsFile, 'utf8'),
  );
  const claim = readings.flatMap(({ claims }) => claims)[0];
  assert.ok(claim);
  claim.statedSeverity = claim.statedSeverity === 'major' ? 'minor' : 'major';
  await writeJson(readingsFile, readings);

  for (const [keptBar, first, second, moment, reason] of [
    ['strict', 'lenient', 'strict', 'kept', /below the agreed share/],
    ['strict', 'strict', 'lenient', 'kept', /receipt of the approved bar/],
    ['strict', 'strict', 'lenient', 'bar', /below the agreed share/],
    ['lenient', 'lenient', 'strict', 'bar', undefined],
  ] as const) {
    await keep((kept) => {
      kept.bar = toDigest(texts[keptBar]);
    });
    await writeFile(barFile, texts[first]);
    let reads = 0;

    {
      using _ = hookFiles({
        name: 'open',
        before: async (target) => {
          reads += target === barFile ? 1 : 0;

          if (moment === 'kept' && target === places.keptFile) {
            await writeFile(barFile, texts[second]);
          }
          // The first pair is graded after the only reading of the bar.
          if (moment === 'bar' && target === readingsFile) {
            await writeFile(barFile, texts[second]);
          }
        },
      });

      if (reason) {
        await assert.rejects(freezeBatch(places), reason);
        await assert.rejects(stat(places.batchFolder), { code: 'ENOENT' });
      } else {
        await freezeBatch(places);
      }
    }
    assert.equal(reads, 1, `${keptBar}, ${first} then ${second}`);
  }
});

test('a batch held to another bar than the keeper has is refused', async () => {
  const { places, keep } = await createBatch();
  await keep((kept) => {
    kept.bar = kept.batch[0] ?? '';
  });

  await assert.rejects(readBatch(places), /another practice bar/);
});

test('needs cover when somebody is recused before the start', async () => {
  const recusals = [
    { personId: 'reader-1', familyId: 'family-1', reason: 'Saw the case.' },
    { personId: 'adjudicator-1', familyId: 'family-2', reason: 'Wrote it.' },
  ];
  const { readCurrent } = await createBatch({ ...team, recusals });
  const { assignments } = await readCurrent();

  assert.deepEqual(
    assignments
      .filter(({ familyId }) => familyId === 'family-1')
      .map(({ pairId }) => pairId)
      .toSorted(),
    ['pair-2', 'pair-3'],
  );
  assert.deepEqual(
    assignments
      .filter(({ familyId }) => familyId === 'family-2')
      .map(({ adjudicatorId }) => adjudicatorId),
    ['adjudicator-2', 'adjudicator-2'],
  );
  await assert.rejects(
    createBatch({
      ...team,
      recusals,
      readerPairs: team.readerPairs.slice(0, 2),
    }),
    /Add a reader pair/,
  );
});

test('any change to the frozen batch shows against the kept digest', async () => {
  const { places, keep, readCurrent } = await createBatch();
  const file = join(places.batchFolder, 'versions/1.json');
  const batch = await readCurrent();
  const [pairOne, pairTwo, pairThree] = team.readerPairs;
  assert.ok(pairOne && pairTwo && pairThree);
  await chmod(file, 0o600);

  for (const changed of [
    {
      ...batch,
      trials: batch.trials.map((trial) => ({
        ...trial,
        condition: trial.condition === 'stock' ? 'short-prompt' : 'stock',
        harness: 'claude-code',
      })),
    },
    {
      ...batch,
      team: {
        ...team,
        readerPairs: [
          { ...pairOne, readerIds: pairTwo.readerIds },
          { ...pairTwo, readerIds: pairOne.readerIds },
          pairThree,
        ],
      },
    },
  ]) {
    await writeJson(file, changed);
    await assert.rejects(readBatch(places), /not the version that was kept/);
  }
  await writeFile(file, `${JSON.stringify(batch, null, 2)}\n`);
  await readBatch(places);
  await keep((kept) => {
    kept.batch.push(...kept.batch);
  });

  await assert.rejects(
    readBatch(places),
    /receipts of 2 versions, and the batch has 1/,
  );
});

test('a batch without the practice place is refused', async () => {
  const { places, keep, readCurrent } = await createBatch();
  const { practicePlace, ...older } = await readCurrent();
  assert.equal(practicePlace, places.practiceFolder);
  const path = join(places.batchFolder, 'versions/1.json');
  const text = JSON.stringify(older);
  await rm(path);
  await writeFile(path, text);
  await keep((kept) => {
    kept.batch = [toDigest(text)];
  });

  await assert.rejects(readCurrent(), /practicePlace/);
});

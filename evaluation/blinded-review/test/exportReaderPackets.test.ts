import assert from 'node:assert/strict';
import { chmod, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ReaderIndex } from '../src/contracts/gradingContracts.ts';
import { readTextFiles } from '../src/files/safeFiles.ts';
import { exportReaderPackets } from '../src/responses/exportReaderPackets.ts';
import {
  createRecorded,
  createReturn,
  toChangedResponse,
} from './support/createBatch.ts';

test('each reader gets only the cases of their pair', async () => {
  const { folder, places, readCurrent } = await createRecorded();
  const outFolder = join(folder, 'readers');
  const { readers } = await exportReaderPackets({ ...places, outFolder });
  const { assignments } = await readCurrent();

  for (const readerId of readers) {
    const expected = assignments.filter(({ readerIds }) =>
      readerIds.includes(readerId),
    );
    const own = join(outFolder, readerId);
    const index: ReaderIndex = JSON.parse(
      await readFile(join(own, 'index.json'), 'utf8'),
    );

    assert.deepEqual(
      index.cases.map(({ readerCaseId }) => readerCaseId),
      expected.map(({ readerCaseId }) => readerCaseId).toSorted(),
    );
    assert.deepEqual(
      (await readdir(join(own, 'cases'))).toSorted(),
      expected.map(({ readerCaseId }) => readerCaseId).toSorted(),
    );
    assert.deepEqual(
      (await readdir(join(own, 'responses'))).toSorted(),
      expected
        .flatMap(({ responses }) => responses)
        .map(({ responseId }) => `${responseId}.md`)
        .toSorted(),
    );
  }
});

test('a packet names no trial, case, input, condition or harness', async () => {
  const { folder, places } = await createRecorded();
  const outFolder = join(folder, 'readers');
  await exportReaderPackets({ ...places, outFolder });
  const files = await readTextFiles(outFolder);

  assert.doesNotMatch(
    files.map(({ path, text }) => `${path}\n${text}`).join('\n'),
    /trial-|feed-[12]|loan-[12]|rooms-[12]|family-|stock|short-prompt|codex|i-[0-9a-f]{16}/,
  );
});

test('the frozen batch leads from a response to its trial and case', async () => {
  const { folder, places, plan, readCurrent } = await createRecorded(
    toChangedResponse('trial-5', (text) => `${text}\nOnly here.\n`),
  );
  const outFolder = join(folder, 'readers');
  await exportReaderPackets({ ...places, outFolder });
  const special = (await readTextFiles(outFolder)).filter(({ text }) =>
    text.includes('Only here.'),
  );
  const responseId = special[0]?.path.split('/').at(-1)?.replace('.md', '');
  const assignment = (await readCurrent()).assignments.find(({ responses }) =>
    responses.some((item) => item.responseId === responseId),
  );

  assert.equal(special.length, 2);
  assert.equal(
    assignment?.responses.find((item) => item.responseId === responseId)
      ?.trialId,
    'trial-5',
  );
  assert.equal(
    assignment?.caseId,
    plan.trials.find(({ trialId }) => trialId === 'trial-5')?.caseId,
  );
});

test('refuses to export before the responses are kept, or when they changed', async () => {
  const early = await createReturn();
  await assert.rejects(
    exportReaderPackets({
      ...early.places,
      outFolder: join(early.folder, 'readers'),
    }),
    /cannot be read/,
  );
  const { folder, places } = await createRecorded();
  const file = join(places.batchFolder, 'responses.json');
  const text = await readFile(file, 'utf8');
  await chmod(file, 0o600);
  await writeFile(file, text.replace('leaves something out', 'is complete'));

  await assert.rejects(
    exportReaderPackets({ ...places, outFolder: join(folder, 'readers') }),
    /not the file that was kept/,
  );
});

import assert from 'node:assert/strict';
import { mkdir, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { toDigest } from '../src/files/toDigest.ts';
import { recordResponses } from '../src/responses/recordResponses.ts';
import {
  createReturn,
  responseText,
  toChangedResponse,
  writeJson,
} from './support/createBatch.ts';

const keyWording = 'The muted filter runs on the other clips only.';

test('refuses a run with another label, input, revision or runner', async () => {
  for (const [change, reason] of [
    [{ condition: 'short-prompt' }, /trial-1 ran with another condition/],
    [{ harness: 'claude-code' }, /trial-1 ran with another harness/],
    [{ inputId: 'i-0' }, /trial-1 ran with another inputId/],
  ] as const) {
    const { input } = await createReturn(({ records }) => {
      const run = records.runs.find(({ trialId }) => trialId === 'trial-1');
      assert.ok(run);
      Object.assign(run, change);
    });
    await assert.rejects(recordResponses(input), reason);
  }
  const otherHead = await createReturn(({ records }) => {
    const [run] = records.runs;
    assert.ok(run);
    run.snapshot = { ...run.snapshot, head: toDigest('moved') };
  });
  await assert.rejects(recordResponses(otherHead.input), /another revision/);
  const missing = await createReturn(({ records }) => {
    records.runs.pop();
  });
  await assert.rejects(recordResponses(missing.input), /exactly one run/);
  const stranger = await createReturn(({ records }) => {
    records.runnerId = 'curator-1';
  });

  await assert.rejects(recordResponses(stranger.input), /not a trial runner/);
});

test('refuses run records that the runner did not report', async () => {
  const { input, keep } = await createReturn();
  await keep((kept) => {
    kept.runs = toDigest('other records');
  });

  await assert.rejects(recordResponses(input), /the runner reported/);
});

test('refuses a response that gives away the reviewer, the case or the defect', async () => {
  for (const line of [
    'As the Short Prompt asks.',
    'Written with review-kit.',
    'This is feed-1.',
    'For trial-9.',
    'See feed-shows-muted-pinned.',
  ]) {
    const { input, places } = await createReturn(
      toChangedResponse('trial-1', (text) => `${text}\n${line}\n`),
    );

    await assert.rejects(recordResponses(input), /give something away/, line);
    await assert.rejects(stat(join(places.batchFolder, 'responses.json')), {
      code: 'ENOENT',
    });
  }
  const { input } = await createReturn(({ records }) => {
    const [run] = records.runs;
    assert.ok(run);
    run.observedChecks = [{ command: 'codex exec tests', outcome: 'passed' }];
  });

  await assert.rejects(recordResponses(input), /names "codex"/);
});

test('a response in the words of a key needs a look and stays as it is', async () => {
  const change = toChangedResponse(
    'trial-1',
    (text) => `${text}\n${keyWording}\n`,
  );
  const { input } = await createReturn(change);
  await assert.rejects(recordResponses(input), /Do not change the response/);
  await writeJson(input.notesFile, [
    {
      kind: 'key-text-checked',
      trialId: 'trial-1',
      reason: 'The run log shows that the reviewer read this from the code.',
    },
  ]);

  assert.equal((await recordResponses(input)).responses, 12);
});

test('refuses a response that changed without a note', async () => {
  const edited = 'Verdict: No blocking findings\n';
  const change = ({ texts }: { texts: Record<string, string> }) => {
    texts['trial-3'] = edited;
  };
  const { input } = await createReturn(change);
  await assert.rejects(recordResponses(input), /not the one the run recorded/);
  await writeJson(input.notesFile, [
    {
      kind: 'edited',
      trialId: 'trial-3',
      preparedDigest: toDigest(edited),
      changes: 'Removed the name of the tool.',
    },
  ]);

  await recordResponses(input);
});

test('refuses claims that are not numbered from 1', async () => {
  const { input } = await createReturn(
    toChangedResponse('trial-3', () => '1. First.\n\n3. Third.\n'),
  );

  await assert.rejects(recordResponses(input), /Number the claims/);
});

test('refuses a linked response and a linked folder of responses', async () => {
  const { folder, input } = await createReturn();
  const outside = join(folder, 'outside');
  const response = join(input.responsesFolder, 'trial-1.md');
  await mkdir(outside);
  await writeFile(join(outside, 'answer.md'), responseText);
  await rm(response);
  await symlink(join(outside, 'answer.md'), response);
  await assert.rejects(recordResponses(input), /is a link/);

  const linked = await createReturn();
  const elsewhere = join(linked.folder, 'elsewhere');
  await rename(linked.input.responsesFolder, elsewhere);
  await symlink(elsewhere, linked.input.responsesFolder);

  await assert.rejects(recordResponses(linked.input), /is a link/);
});

test('records the responses once', async () => {
  const { input } = await createReturn();
  await recordResponses(input);

  await assert.rejects(recordResponses(input), /already exists/);
});

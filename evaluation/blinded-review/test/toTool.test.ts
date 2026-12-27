import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { toTool } from '../checks/toTool.ts';
import { writeJson } from './support/createBatch.ts';
import { createScratch } from './support/createScratch.ts';

async function createTool(version: string) {
  const root = await createScratch();
  const folder = join(root, 'evaluation/nested');
  const tool = join(root, 'node_modules/some-tool');
  await mkdir(folder, { recursive: true });
  await mkdir(tool, { recursive: true });
  await writeJson(join(folder, 'package.json'), {
    devDependencies: { 'some-tool': '1.2.3' },
  });
  await writeJson(join(tool, 'package.json'), { name: 'some-tool', version });

  return { folder, tool };
}

test('accepts a tool from a parent folder only in the pinned version', async () => {
  const same = await createTool('1.2.3');
  const other = await createTool('1.2.4');
  const input = { packageName: 'some-tool', file: 'bin/run' };

  assert.equal(
    toTool({ ...input, folder: same.folder }),
    join(same.tool, 'bin/run'),
  );
  assert.throws(
    () => toTool({ ...input, folder: other.folder }),
    /must be 1\.2\.3, and .* is 1\.2\.4/,
  );
});

test('says which tool is missing', async () => {
  const { folder } = await createTool('1.2.3');

  assert.throws(
    () => toTool({ packageName: 'absent-tool', file: 'bin/run', folder }),
    /absent-tool .* is not installed/,
  );
});

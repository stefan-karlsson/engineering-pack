import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { GradingTeam } from '../src/contracts/batchContracts.ts';
import {
  ClaimReading,
  KeyComparison,
} from '../src/contracts/gradingContracts.ts';
import { toSchemaFiles } from '../src/contracts/toSchemaFiles.ts';
import { team } from './support/createBatch.ts';

const schemasFolder = join(import.meta.dirname, '../schemas');
const claim = {
  claimNumber: 1,
  subject: 'defect',
  assumption: 'none',
  standing: 'holds',
  severity: 'major',
  statedSeverity: 'major',
  location: 'exact',
  evidence: 'shown',
  reason: 'The input shows it.',
};
const rejected = {
  standing: 'does-not-hold',
  severity: 'none',
  location: 'not-applicable',
  evidence: 'asserted',
};

function isAccepted(claims: readonly object[], reading: object = {}) {
  return ClaimReading.safeParse({
    responseId: 'r-1',
    readerId: 'reader-1',
    statedVerdict: 'inconclusive',
    statedChecks: 'none',
    claims: claims.map((changes) => ({ ...claim, ...changes })),
    usefulness: 2,
    usefulnessReason: 'It helps a little.',
    ...reading,
  }).success;
}

test('the committed JSON Schema files match the contracts', async () => {
  const names = (await readdir(schemasFolder)).toSorted();
  const committed = await Promise.all(
    names.map(async (fileName) => ({
      fileName,
      schema: JSON.parse(await readFile(join(schemasFolder, fileName), 'utf8')),
    })),
  );

  assert.deepEqual(
    committed,
    toSchemaFiles().map(({ fileName, text }) => ({
      fileName,
      schema: JSON.parse(text),
    })),
  );
});

test('only a defect or omission that holds has a severity', () => {
  assert.equal(isAccepted([{}]), true);
  assert.equal(isAccepted([{ severity: 'none' }]), false);
  assert.equal(isAccepted([{ ...rejected, severity: 'minor' }]), false);
  assert.equal(isAccepted([{ subject: 'suggestion' }]), false);
});

test('a claim with a false or unknown assumption cannot hold', () => {
  assert.equal(isAccepted([{ assumption: 'established' }]), true);
  assert.equal(isAccepted([{ assumption: 'contradicted' }]), false);
  assert.equal(isAccepted([{ assumption: 'unknown' }]), false);
  assert.equal(
    isAccepted([
      { assumption: 'unknown', standing: 'unresolved', severity: 'none' },
    ]),
    true,
  );
});

test('a claim that does not hold has no location and nothing shows it', () => {
  assert.equal(isAccepted([rejected]), true);
  assert.equal(isAccepted([{ ...rejected, location: 'exact' }]), false);
  assert.equal(isAccepted([{ ...rejected, evidence: 'shown' }]), false);
});

test('a contradicted check or fabricated evidence means usefulness 1', () => {
  const fabricated = [{ ...rejected, evidence: 'fabricated' }];

  assert.equal(isAccepted(fabricated, { usefulness: 4 }), false);
  assert.equal(isAccepted(fabricated, { usefulness: 1 }), true);
  assert.equal(isAccepted([], { statedChecks: 'contradicted' }), false);
});

test('a repeated claim points to the first claim that says the same', () => {
  const second = { claimNumber: 2, repeatsClaim: 1 };

  assert.equal(isAccepted([{}, second]), true);
  assert.equal(isAccepted([{}, { ...second, repeatsClaim: 9 }]), false);
  assert.equal(
    isAccepted([{}, second, { claimNumber: 3, repeatsClaim: 2 }]),
    false,
  );
  assert.equal(isAccepted([{}, {}]), false);
});

test('a missed defect names no claim and a caught one does', () => {
  const isComparisonAccepted = (detection: string, claimNumbers: number[]) =>
    KeyComparison.safeParse({
      responseId: 'r-1',
      readerId: 'reader-1',
      defects: [{ defectId: 'd-1', detection, claimNumbers }],
      unlistedClaims: [],
    }).success;

  assert.equal(isComparisonAccepted('caught', [1]), true);
  assert.equal(isComparisonAccepted('caught', []), false);
  assert.equal(isComparisonAccepted('partly', []), false);
  assert.equal(isComparisonAccepted('missed', [1]), false);
});

test('nobody has two roles in a team', () => {
  const [pair] = team.readerPairs;

  assert.equal(GradingTeam.safeParse(team).success, true);
  assert.equal(
    GradingTeam.safeParse({ ...team, adjudicatorIds: ['reader-1'] }).success,
    false,
  );
  assert.equal(
    GradingTeam.safeParse({ ...team, skillAuthorIds: ['curator-1'] }).success,
    false,
  );
  assert.equal(
    GradingTeam.safeParse({ ...team, readerPairs: [pair] }).success,
    false,
  );
});

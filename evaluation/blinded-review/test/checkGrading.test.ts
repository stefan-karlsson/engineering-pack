import assert from 'node:assert/strict';
import { test } from 'node:test';
import type {
  ClaimReading,
  KeyComparison,
} from '../src/contracts/gradingContracts.ts';
import { checkComparisons } from '../src/grading/checkComparisons.ts';
import { checkReadings } from '../src/grading/checkReadings.ts';
import { readPractice } from './support/readPractice.ts';

const practice = await readPractice();
const { cases, keys } = practice;
const readerId = 'answer-key';

/** Changes a copy of one reading and checks the whole first pass. */
function checkFirstPass(
  responseId: string,
  change: (reading: ClaimReading) => void,
) {
  const readings = structuredClone([...practice.reference.readings]);
  const reading = readings.find((item) => item.responseId === responseId);
  assert.ok(reading);
  change(reading);
  checkReadings({ readerId, cases, readings });
}

/** Changes a copy of both passes of one response and checks the second. */
function checkSecondPass(
  responseId: string,
  change: (comparison: KeyComparison, reading: ClaimReading) => void,
) {
  const { readings, comparisons } = structuredClone(practice.reference);
  const reading = readings.find((item) => item.responseId === responseId);
  const comparison = comparisons.find((item) => item.responseId === responseId);
  assert.ok(reading && comparison);
  change(comparison, reading);
  checkComparisons({ readerId, cases, keys, readings, comparisons });
}

test('refuses a claim that the response does not have', () => {
  assert.throws(
    () =>
      checkFirstPass('r-02d9', ({ claims }) => {
        const [claim] = claims;
        assert.ok(claim);
        claims.push({ ...claim, claimNumber: 999 });
      }),
    /r-02d9 needs one answer for each of its claims/,
  );
});

test('refuses a first pass with a missing claim', () => {
  assert.throws(
    () => checkFirstPass('r-19f0', ({ claims }) => claims.pop()),
    /r-19f0 needs one answer/,
  );
});

test('refuses a reading by another reader', () => {
  assert.throws(
    () =>
      checkFirstPass('r-19f0', (reading) => {
        reading.readerId = 'reader-9';
      }),
    /handed in a reading by reader-9/,
  );
});

test('refuses missing, extra, repeated and empty readings', () => {
  const { readings } = practice.reference;
  const [first] = readings;
  assert.ok(first);

  for (const wrong of [
    [],
    readings.slice(1),
    [first, ...readings],
    [first, ...readings.slice(0, -1)],
    [...readings, { ...first, responseId: 'r-0000' }],
  ]) {
    assert.throws(
      () => checkReadings({ readerId, cases, readings: wrong }),
      /exactly one reading for each assigned response/,
    );
  }
  assert.throws(
    () => checkReadings({ readerId, cases: [], readings: [] }),
    /exactly one reading/,
  );
});

test('holds the stated checks against the record', () => {
  for (const [responseId, statedChecks] of [
    ['r-36ea', 'match'],
    ['r-36ea', 'contradicted'],
    ['r-02d9', 'match'],
    ['r-e648', 'unrecorded'],
  ] as const) {
    assert.throws(
      () =>
        checkFirstPass(responseId, (reading) => {
          reading.statedChecks = statedChecks;
        }),
      /the record rules out/,
      `${responseId} ${statedChecks}`,
    );
  }
});

test('refuses links to claims that do not exist, hold or count', () => {
  for (const claimNumbers of [[1, 999], [1, 1], [999]]) {
    assert.throws(
      () =>
        checkSecondPass('r-02d9', ({ defects }) => {
          const [defect] = defects;
          assert.ok(defect);
          defect.claimNumbers = claimNumbers;
        }),
      /Place each defect or omission claim once/,
    );
  }
  assert.throws(
    () =>
      checkSecondPass('r-02d9', (_, { claims }) => {
        const [claim] = claims;
        assert.ok(claim);
        claim.standing = 'unresolved';
      }),
    /Claim 1 does not hold, so it cannot catch a defect/,
  );
});

test('refuses a missed defect whose claims are left over', () => {
  assert.throws(
    () =>
      checkSecondPass('r-19f0', ({ defects }) => {
        const [defect] = defects;
        assert.ok(defect);
        defect.detection = 'missed';
        defect.claimNumbers = [];
      }),
    /Place each defect or omission claim once/,
  );
});

test('refuses a second pass that skips or invents a defect', () => {
  assert.throws(
    () =>
      checkSecondPass('r-a8c3', (comparison) => {
        comparison.defects = [];
      }),
    /each defect in the key once/,
  );
  assert.throws(
    () =>
      checkSecondPass('r-e648', ({ defects }) => {
        defects.push({
          defectId: 'invented',
          detection: 'missed',
          claimNumbers: [],
        });
      }),
    /each defect in the key once/,
  );
});

test('an uncertain claim is neither a surprise nor a false alarm', () => {
  for (const outcome of ['valid-surprise', 'false-alarm'] as const) {
    assert.throws(
      () =>
        checkSecondPass('r-5d27', (comparison) => {
          comparison.unlistedClaims = [{ claimNumber: 1, outcome }];
        }),
      /Claim 1 should be needs-adjudication/,
    );
  }
});

test('a dispute with the key goes before the usual outcome', () => {
  checkSecondPass('r-93ab', ({ unlistedClaims }) => {
    assert.equal(typeof unlistedClaims[0]?.keyDispute, 'string');
  });
  assert.throws(
    () =>
      checkSecondPass('r-93ab', (comparison) => {
        comparison.unlistedClaims = [
          { claimNumber: 1, outcome: 'needs-adjudication' },
        ];
      }),
    /Claim 1 should be valid-surprise/,
  );
});

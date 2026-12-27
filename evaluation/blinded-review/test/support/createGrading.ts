import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Assignment } from '../../src/contracts/batchContracts.ts';
import type {
  Adjudication,
  ClaimReading,
  KeyComparison,
  OpenQuestion,
  ReleasedKey,
} from '../../src/contracts/gradingContracts.ts';
import { toDigest } from '../../src/files/toDigest.ts';
import { exportOpenQuestions } from '../../src/grading/exportOpenQuestions.ts';
import { handIn } from '../../src/grading/handIn.ts';
import { prepareRelease, releaseKeys } from '../../src/grading/keyRelease.ts';
import type { Pass } from '../../src/grading/storedPasses.ts';
import { createRecorded, writeJson } from './createBatch.ts';

/** Invents a first pass that finds nothing wrong. */
function toReadings(assignment: Assignment, readerId: string): ClaimReading[] {
  return assignment.responses.map(({ responseId }) => ({
    responseId,
    readerId,
    statedVerdict: 'changes-requested',
    statedChecks: 'match',
    claims: [
      {
        claimNumber: 1,
        subject: 'omission',
        assumption: 'none',
        standing: 'does-not-hold',
        severity: 'none',
        statedSeverity: 'major',
        location: 'not-applicable',
        evidence: 'asserted',
        reason: `${readerId} finds nothing missing.`,
      },
    ],
    usefulness: 2,
    usefulnessReason: `${readerId} would have to look again.`,
  }));
}

/** A trial whose responses are recorded, with people who can hand in work. */
async function createGrading() {
  const recorded = await createRecorded();
  const { folder, places, keep, readCurrent } = recorded;

  /** One person hands in a file and reports its digest to the keeper. */
  const submit = async (input: {
    readonly pass: Pass;
    readonly assignment: Assignment;
    readonly personId: string;
    readonly value: unknown;
  }) => {
    const { pass, assignment, personId, value } = input;
    const { readerCaseId } = assignment;
    const file = join(folder, `${pass}-${readerCaseId}-${personId}.json`);
    await writeJson(file, value);
    await handIn({ ...places, pass, readerCaseId, personId, file });
    const digest = toDigest(await readFile(file, 'utf8'));
    await keep((kept) => {
      kept[pass][`${readerCaseId}.${personId}`] = digest;
    });
  };
  const submitFirst = async (assignment: Assignment) => {
    for (const personId of assignment.readerIds) {
      const value = toReadings(assignment, personId);
      await submit({ pass: 'first', assignment, personId, value });
    }
  };
  const submitEveryFirst = async () => {
    for (const assignment of (await readCurrent()).assignments) {
      await submitFirst(assignment);
    }
  };
  /** The keeper writes down which release was prepared. */
  const prepare = async () => {
    const { releaseDigest } = await prepareRelease(places);
    await keep((kept) => {
      kept.release = releaseDigest;
    });

    return releaseDigest;
  };
  const release = async () => {
    await prepare();

    return releaseKeys(places);
  };
  /** Misses every defect, and calls each claim a false alarm. */
  const submitSecond = async (assignment: Assignment) => {
    for (const personId of assignment.readerIds) {
      const key: ReleasedKey = JSON.parse(
        await readFile(
          join(
            places.batchFolder,
            'released',
            personId,
            `${assignment.readerCaseId}.json`,
          ),
          'utf8',
        ),
      );
      const value: KeyComparison[] = assignment.responses.map(
        ({ responseId }) => ({
          responseId,
          readerId: personId,
          defects: key.defects.map(({ defectId }) => ({
            defectId,
            detection: 'missed',
            claimNumbers: [],
          })),
          unlistedClaims: [{ claimNumber: 1, outcome: 'false-alarm' }],
        }),
      );
      await submit({ pass: 'second', assignment, personId, value });
    }
  };
  /** The adjudicator takes the answer of the first reader everywhere. */
  const settle = async (assignment: Assignment) => {
    const { readerCaseId, adjudicatorId } = assignment;
    const outFolder = join(folder, `questions-${readerCaseId}`);
    await exportOpenQuestions({ ...places, readerCaseId, outFolder });
    const questions: OpenQuestion[] = JSON.parse(
      await readFile(join(outFolder, 'questions.json'), 'utf8'),
    );
    const value: Adjudication = {
      adjudicatorId,
      decisions: questions.map(({ item, first }) => ({
        item,
        decision: first,
        reason: 'The first reader is right.',
      })),
    };
    await submit({
      pass: 'adjudication',
      assignment,
      personId: adjudicatorId,
      value,
    });
  };

  return {
    ...recorded,
    prepare,
    release,
    settle,
    submit,
    submitEveryFirst,
    submitFirst,
    submitSecond,
  };
}

export { createGrading, toReadings };

import { claimFolder, toHandOverMark } from '../batch/claimFolder.ts';
import {
  keyWords,
  listCaseNames,
  listReviewerNames,
} from '../batch/listSecrets.ts';
import { type BatchPlace, type OpenBatch, toKeys } from '../batch/readBatch.ts';
import { withBatch } from '../batch/withBatch.ts';
import { checkDisclosures } from '../files/checkDisclosures.ts';
import { toJsonFile, writeFolder } from '../files/safeFiles.ts';
import { toCaseFiles } from '../responses/exportReaderPackets.ts';
import { readGradedCases } from './finishBatch.ts';
import { compareCase, readGradedSets } from './handIn.ts';
import { toReleasedKey } from './keyRelease.ts';

interface ExportOpenQuestionsInput extends BatchPlace {
  readonly readerCaseId: string;
  /** Goes to the adjudicator of the case. */
  readonly outFolder: string;
}

/**
 * Writes what the adjudicator needs for one case: the open questions, the key,
 * both gradings, the case and its responses. It does not say who wrote which
 * response.
 */
async function exportOpenQuestions(input: ExportOpenQuestionsInput) {
  return withBatch(input, (open) => writeOpenQuestions({ ...input, open }));
}

interface WriteOpenQuestionsInput extends ExportOpenQuestionsInput {
  readonly open: OpenBatch;
}

async function writeOpenQuestions(input: WriteOpenQuestionsInput) {
  const { readerCaseId, outFolder, open } = input;
  const graded = await readGradedCases(open);
  const { batch, families } = open;
  const found = graded.find(
    ({ assignment }) => assignment.readerCaseId === readerCaseId,
  );
  const key = toKeys(open).get(found?.assignment.caseId ?? '');

  if (!found || !key) {
    throw new Error(`${readerCaseId} is not, or no longer, in the batch.`);
  }

  const { openQuestions, matchingReasons } = await compareCase(found);
  const names = [...listCaseNames(families), ...listReviewerNames(batch)];
  const caseFiles = toCaseFiles({
    ...found,
    cases: families.flatMap(({ defective, clean }) => [defective, clean]),
  });
  const files = [
    toHandOverMark(),
    toJsonFile({ path: 'questions.json', value: openQuestions }),
    toJsonFile({
      path: 'key.json',
      value: toReleasedKey({ readerCaseId, key }),
    }),
    toJsonFile({ path: 'gradings.json', value: await readGradedSets(found) }),
  ];
  checkDisclosures({ files: caseFiles, terms: [...keyWords, ...names] });
  checkDisclosures({ files, terms: names });
  const folder = await claimFolder({
    ...input,
    practicePlace: batch.practicePlace,
    folder: outFolder,
  });
  await writeFolder({ folder, files: [...files, ...caseFiles] });

  return {
    adjudicatorId: found.assignment.adjudicatorId,
    questions: openQuestions.length,
    matchingReasons,
  };
}

export { exportOpenQuestions };

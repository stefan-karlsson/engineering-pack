import type { CaseFamily } from '../cases/readCaseSet.ts';
import type { Batch } from '../contracts/batchContracts.ts';

/** Field names and words that only a key or a curator's record uses. */
const keyWords = [
  'expectedVerdict',
  'soundBehaviour',
  'alsoAccept',
  'defectId',
  'familyId',
  'planted defect',
  'answer-key',
  'seal-salt',
];

/** Names of cases and families. No reader or reviewer sees them. */
function listCaseNames(families: readonly CaseFamily[]) {
  return families.flatMap(({ familyId, defective, clean }) => [
    familyId,
    defective.key.caseId,
    clean.key.caseId,
  ]);
}

/** Names of planted defects. Nobody sees them before the keys go out. */
function listDefectNames(families: readonly CaseFamily[]) {
  return families.flatMap(({ defective }) =>
    defective.key.defects.map(({ defectId }) => defectId),
  );
}

/** The sentences of every key, not only of the key of one case. */
function listKeyTexts(families: readonly CaseFamily[]) {
  return families.flatMap(({ defective, clean }) => [
    ...defective.key.defects.flatMap(({ claim, consequence, alsoAccept }) => [
      claim,
      consequence,
      ...alsoAccept,
    ]),
    ...[defective, clean].flatMap(({ key }) =>
      key.soundBehaviour.flatMap(({ claim, reason }) => [claim, reason]),
    ),
  ]);
}

/** Words that tell which reviewer wrote a response, or in which trial. */
function listReviewerNames(batch: Pick<Batch, 'revealingTerms' | 'trials'>) {
  return [
    ...batch.revealingTerms,
    ...batch.trials.flatMap(({ trialId, inputId, condition, harness }) => [
      trialId,
      inputId,
      condition,
      harness,
    ]),
  ];
}

export {
  keyWords,
  listCaseNames,
  listDefectNames,
  listKeyTexts,
  listReviewerNames,
};

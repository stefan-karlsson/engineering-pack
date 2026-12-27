import { isDeepStrictEqual } from 'node:util';
import type { CaseFamily } from '../cases/readCaseSet.ts';
import { toSnapshotText } from '../cases/toSnapshotText.ts';
import type { Batch } from '../contracts/batchContracts.ts';
import { checkTrialPlan } from './checkTrialPlan.ts';
import { listRecused } from './drawAssignments.ts';

interface CheckBatchInput {
  readonly batch: Batch;
  readonly families: readonly CaseFamily[];
}

/** Refuses a batch that breaks a rule of custody.md. */
function checkBatch(input: CheckBatchInput) {
  const { batch, families } = input;
  checkTrialPlan({ trials: batch.trials, families });
  const problems = [
    ...listTrialProblems(input),
    ...families.flatMap((family) => listFamilyProblems({ batch, family })),
    ...batch.assignments.flatMap((assignment) =>
      listAssignmentProblems({ batch, assignment }),
    ),
    ...(batch.version === 1 ? listUnevenPairs(input) : []),
    ...(isDeepStrictEqual(
      batch.practice.map(({ pairId }) => pairId).toSorted(),
      batch.team.readerPairs.map(({ pairId }) => pairId).toSorted(),
    )
      ? []
      : ['Every working pair and cover pair needs a practice record.']),
  ];

  if (problems.length > 0) {
    throw new Error(`The batch is not allowed. ${problems.join(' ')}`);
  }
}

function listTrialProblems(input: CheckBatchInput) {
  const { batch, families } = input;
  const snapshots = new Map(
    families.flatMap(({ defective, clean }) =>
      [defective, clean].map(({ key, snapshot }) => [key.caseId, snapshot]),
    ),
  );

  return batch.trials
    .filter(
      ({ caseId, snapshot }) =>
        toSnapshotText(snapshots.get(caseId)) !== toSnapshotText(snapshot),
    )
    .map(({ trialId }) => `${trialId} was planned for another revision.`);
}

interface FamilyInBatch {
  readonly batch: Batch;
  readonly family: CaseFamily;
}

function listFamilyProblems(input: FamilyInBatch) {
  const { batch, family } = input;
  const { familyId, defective, clean } = family;
  const isRetired = batch.retired.some((item) => item.familyId === familyId);
  const current = batch.assignments.filter(
    (item) => item.familyId === familyId,
  );
  const expected = isRetired ? [] : [defective.key.caseId, clean.key.caseId];
  const readers = [
    ...current,
    ...batch.replaced.filter(
      (item) =>
        item.familyId === familyId && item.because !== 'adjudicator-recusal',
    ),
  ].flatMap(({ readerIds }) => readerIds);

  return [
    ...(isDeepStrictEqual(
      current.map(({ caseId }) => caseId).toSorted(),
      expected.toSorted(),
    )
      ? []
      : [`Every case of ${familyId} needs exactly one reader pair.`]),
    ...(new Set(readers).size === readers.length
      ? []
      : [`A reader gets more than one case of ${familyId}.`]),
  ];
}

interface AssignmentInBatch {
  readonly batch: Batch;
  readonly assignment: Batch['assignments'][number];
}

function listAssignmentProblems(input: AssignmentInBatch) {
  const { batch, assignment } = input;
  const { team, trials, laterRecusals } = batch;
  const { caseId, familyId, pairId, readerIds, adjudicatorId } = assignment;
  const pair = team.readerPairs.find((item) => item.pairId === pairId);
  const recused = listRecused({
    recusals: [...team.recusals, ...laterRecusals],
    familyId,
  });

  return [
    ...(isDeepStrictEqual(pair?.readerIds, readerIds) &&
    team.adjudicatorIds.includes(adjudicatorId)
      ? []
      : [`${caseId} names people who are not in that role.`]),
    ...[...readerIds, adjudicatorId]
      .filter((personId) => recused.includes(personId))
      .map((personId) => `${personId} is recused from ${familyId}.`),
    ...(isDeepStrictEqual(
      assignment.responses.map(({ trialId }) => trialId).toSorted(),
      trials
        .filter((trial) => trial.caseId === caseId)
        .map(({ trialId }) => trialId)
        .toSorted(),
    )
      ? []
      : [`${caseId} needs every planned response once.`]),
  ];
}

function listUnevenPairs(input: CheckBatchInput) {
  const { batch, families } = input;
  const defective = new Set(
    families.map((family) => family.defective.key.caseId),
  );

  return batch.team.readerPairs.flatMap(({ pairId }) => {
    const mine = batch.assignments.filter((item) => item.pairId === pairId);
    const defects = mine.filter(({ caseId }) => defective.has(caseId)).length;

    return Math.abs(2 * defects - mine.length) > 1
      ? [`${pairId} gets an uneven share of the two sides.`]
      : [];
  });
}

interface CheckNextVersionInput {
  readonly previous: Batch;
  readonly next: Batch;
}

/**
 * Refuses a new version that changes what was frozen, drops history or moves
 * an assignment without a record of the old one.
 */
function checkNextVersion(input: CheckNextVersionInput) {
  const { previous, next } = input;
  const toFrozen = ({
    seal,
    revealingTerms,
    trials,
    team,
    bar,
    practice,
    practicePlace,
  }: Batch) => ({
    seal,
    revealingTerms,
    trials,
    team,
    bar,
    practice,
    practicePlace,
  });
  const isHistoryKept = (
    ['laterRecusals', 'replaced', 'retired'] as const
  ).every((field) =>
    isDeepStrictEqual(
      next[field].slice(0, previous[field].length),
      previous[field],
    ),
  );
  const added = next.replaced.slice(previous.replaced.length);
  const isEveryMoveRecorded = previous.assignments.every((assignment) => {
    const isKept = next.assignments.some((item) =>
      isDeepStrictEqual(item, assignment),
    );
    const records = added.filter(
      ({ replacedInVersion, because: _, ...old }) =>
        replacedInVersion === next.version &&
        isDeepStrictEqual(old, assignment),
    );

    return records.length === (isKept ? 0 : 1);
  });

  if (
    next.version !== previous.version + 1 ||
    !isDeepStrictEqual(toFrozen(previous), toFrozen(next)) ||
    !isHistoryKept ||
    !isEveryMoveRecorded
  ) {
    throw new Error(
      `Version ${next.version} of the batch changes something that was frozen.`,
    );
  }
}

export { checkBatch, checkNextVersion };

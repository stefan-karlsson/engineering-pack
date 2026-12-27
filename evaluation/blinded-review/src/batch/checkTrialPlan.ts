import type { CaseFamily } from '../cases/readCaseSet.ts';
import type { Batch } from '../contracts/batchContracts.ts';

interface CheckTrialPlanInput {
  readonly trials: readonly Pick<
    Batch['trials'][number],
    'trialId' | 'caseId' | 'condition' | 'harness'
  >[];
  readonly families: readonly CaseFamily[];
}

/**
 * Refuses a plan unless every reviewer gets every case of the sealed set, and
 * each case equally often. A partial plan would leave the counts and the pairs
 * wrong.
 */
function checkTrialPlan(input: CheckTrialPlanInput) {
  const { trials, families } = input;
  const caseIds = families.flatMap(({ defective, clean }) => [
    defective.key.caseId,
    clean.key.caseId,
  ]);
  const reviewers = Map.groupBy(trials, ({ condition, harness }) =>
    [condition, harness].join(' with '),
  );
  const problems = [
    ...trials
      .filter(({ caseId }) => !caseIds.includes(caseId))
      .map(({ trialId }) => `${trialId} names a case that is not in the set.`),
    ...[...reviewers].flatMap(([reviewer, planned]) => {
      const counts = caseIds.map(
        (caseId) => planned.filter((trial) => trial.caseId === caseId).length,
      );

      return counts.includes(0) || new Set(counts).size > 1
        ? [`${reviewer} needs every case of the set, equally often.`]
        : [];
    }),
  ];

  if (problems.length > 0) {
    throw new Error(`The trial plan is not allowed. ${problems.join(' ')}`);
  }
}

export { checkTrialPlan };

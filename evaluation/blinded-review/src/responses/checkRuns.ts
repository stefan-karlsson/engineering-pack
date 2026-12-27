import { toSnapshotText } from '../cases/toSnapshotText.ts';
import type { Batch, RunRecords } from '../contracts/batchContracts.ts';

interface CheckRunsInput {
  readonly batch: Batch;
  readonly frozenDigest: string;
  readonly records: RunRecords;
}

/**
 * Holds what the runner saw against what was frozen: the batch, the input, the
 * case revision, the condition and the harness of every trial.
 */
function checkRuns(input: CheckRunsInput) {
  const { batch, frozenDigest, records } = input;
  const { runs, runnerId, batchDigest } = records;
  const planned = batch.trials.map(({ trialId }) => trialId).toSorted();
  const recorded = runs.map(({ trialId }) => trialId).toSorted();
  const problems = [
    ...(batchDigest === frozenDigest
      ? []
      : ['They were made for another batch.']),
    ...(batch.team.trialRunnerIds.includes(runnerId)
      ? []
      : [`${runnerId} is not a trial runner.`]),
    ...(planned.join() === recorded.join()
      ? []
      : ['Every trial needs exactly one run.']),
    ...batch.trials.flatMap((trial) => {
      const run = runs.find(({ trialId }) => trialId === trial.trialId);

      return run
        ? [
            ...(['inputId', 'condition', 'harness'] as const)
              .filter((field) => run[field] !== trial[field])
              .map((field) => `${trial.trialId} ran with another ${field}.`),
            ...(toSnapshotText(run.snapshot) === toSnapshotText(trial.snapshot)
              ? []
              : [`${trial.trialId} reviewed another revision.`]),
          ]
        : [];
    }),
  ];

  if (problems.length > 0) {
    throw new Error(`The runs do not match the batch. ${problems.join(' ')}`);
  }
}

export { checkRuns };

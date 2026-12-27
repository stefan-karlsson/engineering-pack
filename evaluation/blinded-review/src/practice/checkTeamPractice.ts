import type { GradingTeam } from '../contracts/batchContracts.ts';
import type { PracticeBar } from '../contracts/gradingContracts.ts';
import { toJsonFile } from '../files/safeFiles.ts';
import { toDigest } from '../files/toDigest.ts';
import { checkPractice } from './checkPractice.ts';

interface CheckTeamPracticeInput {
  readonly practiceFolder: string;
  readonly team: GradingTeam;
  /** Every pair is held to this one. */
  readonly bar: PracticeBar;
}

/**
 * Makes the practice record of every working pair and cover pair again, from
 * the files the readers wrote, and refuses a pair that is not ready.
 */
async function checkTeamPractice(input: CheckTeamPracticeInput) {
  return Promise.all(
    input.team.readerPairs.map(async ({ pairId }) => {
      const record = await checkPractice({ ...input, pairId });

      if (record.problems.length > 0) {
        throw new Error(
          `${pairId} cannot start yet. ${record.problems.join(' ')}`,
        );
      }

      const { text } = toJsonFile({ path: '', value: record });

      return { pairId, digest: toDigest(text) };
    }),
  );
}

export { checkTeamPractice };

import type {
  Assignment,
  RecordedResponses,
} from '../contracts/batchContracts.ts';
import type { RosterCase } from '../contracts/gradingContracts.ts';

interface ToRosterCaseInput {
  readonly assignment: Assignment;
  readonly responses: RecordedResponses['responses'];
}

/** Lists what a reader must grade in one case. */
function toRosterCase(input: ToRosterCaseInput): RosterCase {
  const { assignment, responses } = input;

  return {
    readerCaseId: assignment.readerCaseId,
    caseId: assignment.caseId,
    responses: assignment.responses.map(({ responseId, trialId }) => {
      const recorded = responses.find((item) => item.trialId === trialId);

      if (!recorded) {
        throw new Error(`${trialId} has no recorded response.`);
      }

      const { claimNumbers, observedChecks } = recorded;

      return { responseId, claimNumbers, observedChecks };
    }),
  };
}

export { toRosterCase };

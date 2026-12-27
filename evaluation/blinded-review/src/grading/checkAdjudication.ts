import type {
  Adjudication,
  OpenQuestion,
} from '../contracts/gradingContracts.ts';
import { possibleAnswers } from './listAnswers.ts';

interface CheckAdjudicationInput {
  readonly adjudicatorId: string;
  readonly openQuestions: readonly OpenQuestion[];
  readonly adjudication: Adjudication;
}

/** Answers that leave a claim open. An adjudicator says `unsettled` instead. */
const openAnswers = ['needs-adjudication', 'not-compared'];

/** Refuses decisions that skip a question, answer another or settle nothing. */
function checkAdjudication(input: CheckAdjudicationInput) {
  const { adjudicatorId, openQuestions, adjudication } = input;
  const { decisions } = adjudication;
  const asked = openQuestions.map(({ item }) => item).toSorted();
  const answered = decisions.map(({ item }) => item).toSorted();
  const wrong = decisions.filter(
    ({ item, decision }) => !listDecisions(item).includes(decision),
  );

  if (adjudication.adjudicatorId !== adjudicatorId) {
    throw new Error(`These decisions are not by ${adjudicatorId}.`);
  }

  if (JSON.stringify(asked) !== JSON.stringify(answered)) {
    throw new Error('Every open question needs one decision, and no other.');
  }

  if (wrong.length > 0) {
    throw new Error(
      wrong
        .map(({ item }) => `${item} can be ${listDecisions(item).join(', ')}.`)
        .join(' '),
    );
  }
}

function listDecisions(item: string) {
  const question = item.slice(item.lastIndexOf(' ') + 1);
  const answers = (possibleAnswers[question] ?? []).filter(
    (answer) => !openAnswers.includes(answer),
  );

  return question === 'claimOutcome' ? [...answers, 'unsettled'] : answers;
}

export { checkAdjudication };

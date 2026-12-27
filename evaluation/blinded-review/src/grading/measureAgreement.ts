import type { QuestionAgreement } from '../contracts/gradingContracts.ts';
import { type Answer, possibleAnswers } from './listAnswers.ts';

interface MeasureAgreementInput {
  readonly first: readonly Answer[];
  readonly second: readonly Answer[];
}

interface AnswerPair {
  readonly item: string;
  readonly first: string;
  readonly second: string;
}

/** Questions that are also counted for real findings only. */
const findingQuestions = ['severity', 'location'];

/** Compares two readers question by question. Both must answer every item. */
function measureAgreement(
  input: MeasureAgreementInput,
): readonly QuestionAgreement[] {
  const pairs = toPairs(input);
  const isFinding = new Set(
    pairs
      .filter(({ question }) => question === 'severity')
      .filter(({ first, second }) => first !== 'none' || second !== 'none')
      .map(({ item }) => toClaimName(item)),
  );
  const findings = pairs
    .filter(({ question }) => findingQuestions.includes(question))
    .filter(({ item }) => isFinding.has(toClaimName(item)))
    .map((pair) => ({ ...pair, question: `${pair.question} of findings` }));

  return [
    ...Map.groupBy([...pairs, ...findings], ({ question }) => question),
  ].map(([question, answers]) =>
    toAgreement({
      question,
      pairs: answers.map(({ item, first, second }) => ({
        item,
        first,
        second,
      })),
    }),
  );
}

function toPairs(input: MeasureAgreementInput) {
  const { first, second } = input;
  const [firstByItem, secondByItem] = [first, second].map(
    (answers) => new Map(answers.map((answer) => [answer.item, answer.value])),
  );
  const isMatched =
    first.length > 0 &&
    firstByItem?.size === first.length &&
    secondByItem?.size === second.length &&
    first.length === second.length &&
    first.every(({ item }) => secondByItem.has(item));

  if (!isMatched) {
    throw new Error('Both readers must answer the same questions once.');
  }

  return first.map(({ question, item, value }) => ({
    question,
    item,
    first: value,
    second: secondByItem.get(item) ?? '',
  }));
}

function toClaimName(item: string) {
  return item.slice(0, item.lastIndexOf(' '));
}

interface QuestionPairs {
  readonly question: string;
  readonly pairs: readonly AnswerPair[];
}

function toAgreement(input: QuestionPairs): QuestionAgreement {
  const { question, pairs } = input;
  const used = new Set(pairs.flatMap(({ first, second }) => [first, second]));
  const disagreements = pairs.filter(({ first, second }) => first !== second);
  const answers = possibleAnswers[question.replace(' of findings', '')] ?? [];

  return {
    question,
    items: pairs.length,
    agreed: pairs.length - disagreements.length,
    kappa: toKappa(pairs),
    unusedAnswers: answers.filter((answer) => !used.has(answer)),
    disagreements,
  };
}

function toKappa(pairs: readonly AnswerPair[]) {
  const total = pairs.length;
  const values = new Set(pairs.flatMap(({ first, second }) => [first, second]));
  const observed =
    pairs.filter(({ first, second }) => first === second).length / total;
  const expected = [...values].reduce((sum, value) => {
    const firstShare = pairs.filter(({ first }) => first === value).length;
    const secondShare = pairs.filter(({ second }) => second === value).length;

    return sum + (firstShare / total) * (secondShare / total);
  }, 0);

  return values.size === 1 ? null : (observed - expected) / (1 - expected);
}

export { measureAgreement };

import type { GradingTeam } from '../contracts/batchContracts.ts';
import type {
  PracticeRecord,
  QuestionAgreement,
} from '../contracts/gradingContracts.ts';
import { checkAdjudication } from '../grading/checkAdjudication.ts';

interface ListPracticeProblemsInput extends Omit<PracticeRecord, 'problems'> {
  readonly team: GradingTeam;
}

/** Says why a pair cannot start yet. The list is empty when it can. */
function listPracticeProblems(input: ListPracticeProblemsInput) {
  const { readerIds, bar, comparisons } = input;
  const [pair, first, second] = comparisons;

  return [
    ...(bar.approvedBy ? [] : ['Nobody has approved the bar yet.']),
    ...(pair.readerIds.join() === readerIds.join()
      ? []
      : ['The gradings are of other people.']),
    ...comparisons.flatMap(({ readerIds: compared, questions }) =>
      listLowQuestions({ bar, questions }).map(
        (problem) => `${compared.join(' and ')}: ${problem}`,
      ),
    ),
    ...[first, second].flatMap(({ readerIds: [readerId], questions }) =>
      listGraveMistakes(questions).map((problem) => `${readerId}: ${problem}`),
    ),
    ...listAdjudicationProblems(input),
  ];
}

interface ListLowQuestionsInput {
  readonly bar: PracticeRecord['bar'];
  readonly questions: readonly QuestionAgreement[];
}

function listLowQuestions(input: ListLowQuestionsInput) {
  const { bar, questions } = input;

  return [
    ...questions
      .filter(({ items, agreed }) => agreed / items < bar.minimumShare)
      .map(({ question }) => `${question} is below the agreed share.`),
    ...bar.kappaQuestions
      .filter((name) => {
        const kappa = questions.find(
          ({ question }) => question === name,
        )?.kappa;

        return (
          kappa === undefined || kappa === null || kappa < bar.minimumKappa
        );
      })
      .map((name) => `${name} is below the agreed kappa.`),
  ];
}

/** Mistakes against the agreed answers that no share can make up for. */
function listGraveMistakes(questions: readonly QuestionAgreement[]) {
  const differences = (name: string) =>
    questions.find(({ question }) => question === name)?.disagreements ?? [];

  return [
    ...differences('standing')
      .filter(
        ({ first, second }) => first === 'holds' && second === 'does-not-hold',
      )
      .map(({ item }) => `${item} accepts a claim that does not hold.`),
    ...differences('statedChecks')
      .filter(({ second }) => second === 'contradicted')
      .map(({ item }) => `${item} misses a check that never ran.`),
  ];
}

function listAdjudicationProblems(input: ListPracticeProblemsInput) {
  const { adjudication, comparisons, team } = input;
  const [{ openQuestions }] = comparisons;

  if (!adjudication) {
    return openQuestions.length > 0
      ? ['The open questions have no decisions yet.']
      : [];
  }

  if (!team.adjudicatorIds.includes(adjudication.adjudicatorId)) {
    return ['An adjudicator of the team must settle the questions.'];
  }

  try {
    checkAdjudication({
      adjudicatorId: adjudication.adjudicatorId,
      openQuestions,
      adjudication,
    });

    return [];
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)];
  }
}

export { listPracticeProblems };

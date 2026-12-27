import { randomInt } from 'node:crypto';
import type { CaseFamily } from '../cases/readCaseSet.ts';
import type {
  Assignment,
  Batch,
  GradingTeam,
} from '../contracts/batchContracts.ts';
import { createOpaqueId } from './createOpaqueId.ts';

type Trials = readonly Pick<Batch['trials'][number], 'trialId' | 'caseId'>[];
type ReaderPair = GradingTeam['readerPairs'][number];

interface DrawAssignmentsInput {
  readonly families: readonly CaseFamily[];
  readonly team: GradingTeam;
  readonly trials: Trials;
}

/** Gives each case of a family to its own reader pair, at random and evenly. */
function drawAssignments(input: DrawAssignmentsInput): readonly Assignment[] {
  const { families, team, trials } = input;
  const cases = new Map(team.readerPairs.map(({ pairId }) => [pairId, 0]));
  const defects = new Map(cases);
  const count = (counts: ReadonlyMap<string, number>, pair: ReaderPair) =>
    counts.get(pair.pairId) ?? 0;
  /** Above zero when the pair has more defective cases than clean ones. */
  const lean = (pair: ReaderPair) =>
    2 * count(defects, pair) - count(cases, pair);
  const assignments = toShuffled(families).flatMap(
    ({ familyId, defective, clean }) => {
      const barred = listRecused({ recusals: team.recusals, familyId });
      const [first, second] = toShuffled(listFreePairs({ team, barred }))
        .toSorted((left, right) => count(cases, left) - count(cases, right))
        .slice(0, 2)
        .toSorted((left, right) => lean(left) - lean(right));
      const [adjudicatorId] = toShuffled(
        listFreeAdjudicators({ team, barred }),
      );

      if (!first || !second || !adjudicatorId) {
        throw new Error(
          `${familyId} needs two reader pairs and an adjudicator who may see it.`,
        );
      }

      cases.set(first.pairId, count(cases, first) + 1);
      cases.set(second.pairId, count(cases, second) + 1);
      defects.set(first.pairId, count(defects, first) + 1);

      return [
        { pair: first, caseId: defective.key.caseId },
        { pair: second, caseId: clean.key.caseId },
      ].map((side) =>
        createAssignment({ ...side, familyId, adjudicatorId, trials }),
      );
    },
  );

  return toShuffled(assignments);
}

interface CreateAssignmentInput {
  readonly caseId: string;
  readonly familyId: string;
  readonly adjudicatorId: string;
  readonly pair: ReaderPair;
  readonly trials: Trials;
}

/** Gives a case and its responses new names, in an order that says nothing. */
function createAssignment(input: CreateAssignmentInput): Assignment {
  const { caseId, familyId, adjudicatorId, pair, trials } = input;

  return {
    caseId,
    familyId,
    readerCaseId: createOpaqueId('c'),
    ...pair,
    adjudicatorId,
    responses: trials
      .filter((trial) => trial.caseId === caseId)
      .map(({ trialId }) => ({ trialId, responseId: createOpaqueId('r') }))
      .toSorted((left, right) =>
        left.responseId.localeCompare(right.responseId),
      ),
  };
}

interface ListRecusedInput {
  readonly recusals: GradingTeam['recusals'];
  readonly familyId: string;
}

function listRecused(input: ListRecusedInput) {
  return input.recusals
    .filter(({ familyId }) => familyId === input.familyId)
    .map(({ personId }) => personId);
}

interface FreePeopleInput {
  readonly team: GradingTeam;
  /** People who may not see this family. */
  readonly barred: readonly string[];
}

function listFreePairs(input: FreePeopleInput) {
  return input.team.readerPairs.filter(
    ({ readerIds }) => !readerIds.some((id) => input.barred.includes(id)),
  );
}

function listFreeAdjudicators(input: FreePeopleInput) {
  return input.team.adjudicatorIds.filter((id) => !input.barred.includes(id));
}

function toShuffled<Item>(items: readonly Item[]) {
  const left = [...items];

  return items.flatMap(() => left.splice(randomInt(left.length), 1));
}

export {
  createAssignment,
  drawAssignments,
  listFreeAdjudicators,
  listFreePairs,
  listRecused,
  toShuffled,
};

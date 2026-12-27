import type { Batch, Recusal } from '../contracts/batchContracts.ts';
import { findRelease } from '../grading/keyRelease.ts';
import { checkBatch, checkNextVersion } from './checkBatch.ts';
import {
  createAssignment,
  listFreeAdjudicators,
  listFreePairs,
  listRecused,
  toShuffled,
} from './drawAssignments.ts';
import { type BatchPlace, type OpenBatch, writeVersion } from './readBatch.ts';
import { withBatch } from './withBatch.ts';

interface RecusePersonInput extends BatchPlace {
  readonly recusal: Recusal;
}

/**
 * Takes one person off one family. Only the cases they hold move, to people
 * who have seen nothing of the family. Everything else keeps its names.
 */
async function recusePerson(input: RecusePersonInput) {
  const { recusal } = input;

  return withBatch(input, async (open) => {
    const areKeysOut = await areKeysOutOrShut(open);
    const next = toRecusedBatch({ batch: open.batch, recusal, areKeysOut });

    return writeNextVersion({ open, next });
  });
}

/**
 * Says whether the keys are out. Nothing may move while a release is on its
 * way, because it names the people who get a key.
 */
async function areKeysOutOrShut(open: OpenBatch) {
  const release = await findRelease(open);

  if (release && !release.isPublished) {
    throw new Error(
      'A key release is on its way. Finish it before anything else changes.',
    );
  }

  return release !== undefined;
}

interface RetireFamilyInput extends BatchPlace {
  readonly familyId: string;
  readonly reason: string;
}

/** Takes a whole family out, when nobody is left who can grade it blind. */
async function retireFamily(input: RetireFamilyInput) {
  const { familyId, reason } = input;

  return withBatch(input, async (open) => {
    await areKeysOutOrShut(open);

    return writeNextVersion({
      open,
      next: toRetiredBatch({ batch: open.batch, familyId, reason }),
    });
  });
}

interface ToRetiredBatchInput {
  readonly batch: Batch;
  readonly familyId: string;
  readonly reason: string;
}

function toRetiredBatch(input: ToRetiredBatchInput): Batch {
  const { batch, familyId, reason } = input;
  const version = batch.version + 1;
  const affected = batch.assignments.filter(
    (item) => item.familyId === familyId,
  );

  if (affected.length === 0) {
    throw new Error(`${familyId} is not in this batch.`);
  }

  return {
    ...batch,
    version,
    assignments: batch.assignments.filter((item) => !affected.includes(item)),
    replaced: [
      ...batch.replaced,
      ...affected.map((item) => ({
        ...item,
        replacedInVersion: version,
        because: 'family-retired' as const,
      })),
    ],
    retired: [...batch.retired, { familyId, reason }],
  };
}

interface ToRecusedBatchInput {
  readonly batch: Batch;
  readonly recusal: Recusal;
  /** Whether the readers have the keys, so nobody new can read blind. */
  readonly areKeysOut: boolean;
}

function toRecusedBatch(input: ToRecusedBatchInput): Batch {
  const { batch, recusal, areKeysOut } = input;
  const { team, trials } = batch;
  const { personId, familyId } = recusal;
  const version = batch.version + 1;
  const isReader = team.readerPairs.some(({ readerIds }) =>
    readerIds.includes(personId),
  );

  if (!isReader && !team.adjudicatorIds.includes(personId)) {
    throw new Error(`${personId} is not a reader or an adjudicator.`);
  }

  const laterRecusals = [...batch.laterRecusals, recusal];
  const ofFamily = batch.assignments.filter(
    (item) => item.familyId === familyId,
  );
  const affected = ofFamily.filter(
    ({ readerIds, adjudicatorId }) =>
      readerIds.includes(personId) || adjudicatorId === personId,
  );
  const recused = listRecused({
    recusals: [...team.recusals, ...laterRecusals],
    familyId,
  });
  const seen = [...ofFamily, ...batch.replaced].filter(
    (item) => item.familyId === familyId,
  );
  const [pair] = toShuffled(
    listFreePairs({
      team,
      barred: [...recused, ...seen.flatMap(({ readerIds }) => readerIds)],
    }),
  );
  const [adjudicatorId] = toShuffled(
    listFreeAdjudicators({ team, barred: recused }),
  );
  const isBlocked =
    affected.length > 0 &&
    (isReader ? areKeysOut || pair === undefined : adjudicatorId === undefined);

  if (isBlocked) {
    throw new Error(
      `Nobody is left who can take over ${familyId} without having seen it. Stop work on it, retire the family and write a new one.`,
    );
  }

  const toMoved = (item: Batch['assignments'][number]) =>
    isReader
      ? createAssignment({ ...item, pair: pair ?? item, trials })
      : { ...item, adjudicatorId: adjudicatorId ?? item.adjudicatorId };

  return {
    ...batch,
    version,
    laterRecusals,
    assignments: batch.assignments.map((item) =>
      affected.includes(item) ? toMoved(item) : item,
    ),
    replaced: [
      ...batch.replaced,
      ...affected.map((item) => ({
        ...item,
        replacedInVersion: version,
        because: isReader
          ? ('reader-recusal' as const)
          : ('adjudicator-recusal' as const),
      })),
    ],
  };
}

interface WriteNextVersionInput {
  readonly open: OpenBatch;
  readonly next: Batch;
}

/** Writes the next version and names the hand-outs that no longer count. */
async function writeNextVersion(input: WriteNextVersionInput) {
  const { open, next } = input;
  checkNextVersion({ previous: open.batch, next });
  checkBatch({ batch: next, families: open.families });
  const written = await writeVersion({ ...open, batch: next });

  return {
    ...written,
    revoked: next.replaced
      .slice(open.batch.replaced.length)
      .map(({ readerCaseId, readerIds, adjudicatorId, because }) => ({
        readerCaseId,
        because,
        from: because === 'adjudicator-recusal' ? [adjudicatorId] : readerIds,
      })),
  };
}

export { recusePerson, retireFamily, toRecusedBatch, toRetiredBatch };

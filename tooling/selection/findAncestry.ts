import type { CommitId } from "./CommitId.ts";
import type { CommitPair, Repository } from "./Repository.ts";

export interface Ancestry {
  /** The closest common ancestors that the repository held. */
  readonly ancestors: readonly CommitId[];
  /** False when old commits were missing before or after the search. */
  readonly isComplete: boolean;
}

/**
 * Finds what two commits have in common. Another process can cut or complete
 * the history meanwhile, so the history has to be full on both sides of the
 * search. A cut that comes and goes in between is not seen.
 */
export async function findAncestry(
  pair: CommitPair,
  repository: Repository,
): Promise<Ancestry> {
  const wasFull = await repository.hasFullHistory();
  const ancestors = await repository.listCommonAncestors(pair);
  const isStillFull = await repository.hasFullHistory();

  return { ancestors, isComplete: wasFull && isStillFull };
}

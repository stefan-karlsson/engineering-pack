import { findAncestry } from "./findAncestry.ts";
import type { CommitPair, LocalWork, Repository } from "./Repository.ts";
import type {
  BaseRelation,
  BranchRequest,
  ChangeRequest,
  Clarification,
  RangeRequest,
  SelectedChange,
  SelectionOutcome,
} from "./SelectionOutcome.ts";
import { selectBranchPoint } from "./selectBranchPoint.ts";
import { selectBranch, selectRevision } from "./selectRevision.ts";

export interface SelectChangeInput {
  readonly request: ChangeRequest;
  readonly repository: Repository;
}

/** What a branch request said when the selection started. */
interface ReadBranchRequest {
  readonly head: string | undefined;
  readonly target: string | undefined;
  readonly isLimitedToCommits: boolean;
  readonly observedLocalWork: LocalWork | undefined;
}

type Comparison = Pick<
  SelectedChange,
  | "comparison"
  | "baseSource"
  | "baseRelation"
  | "revisions"
  | "excludedLocalWork"
> & { readonly kind: "comparison" };

/**
 * Selects the two commits a review compares, or returns what to ask the
 * developer. It never guesses, only reads committed work, and never looks at the
 * index or the checkout. The request is read once, before anything else, so a
 * later change to it has no effect.
 */
export async function selectChange(
  input: SelectChangeInput,
): Promise<SelectionOutcome> {
  const { request, repository } = input;
  const selected =
    request.kind === "range"
      ? await compareRange(request, repository)
      : await compareBranch(readBranchRequest(request), repository);
  if (selected.kind === "clarification") {
    return selected;
  }

  const { comparison } = selected;
  if (comparison.base === comparison.head) {
    return { kind: "clarification", reason: "nothing-committed" };
  }

  return {
    ...selected,
    kind: "selected",
    changedFiles: await repository.listChangedFiles(comparison),
  };
}

async function compareRange(
  request: RangeRequest,
  repository: Repository,
): Promise<Comparison | Clarification> {
  const { base: writtenBase, head: writtenHead } = request;
  const base = await selectRevision({
    role: "base",
    written: writtenBase,
    repository,
  });
  if (base.kind === "clarification") {
    return base;
  }

  const head = await selectRevision({
    role: "head",
    written: writtenHead,
    repository,
  });
  if (head.kind === "clarification") {
    return head;
  }

  const comparison = {
    base: base.resolved.commitId,
    head: head.resolved.commitId,
  };

  return {
    kind: "comparison",
    comparison,
    baseSource: "explicit",
    baseRelation: await findBaseRelation(comparison, repository),
    revisions: [base, head],
    excludedLocalWork: { kind: "not-inspected" },
  };
}

async function findBaseRelation(
  pair: CommitPair,
  repository: Repository,
): Promise<BaseRelation> {
  const { ancestors, isComplete } = await findAncestry(pair, repository);
  if (ancestors.includes(pair.base)) {
    return "ancestor";
  }
  if (ancestors.includes(pair.head)) {
    return "descendant";
  }
  if (!isComplete) {
    return "unknown";
  }

  return ancestors.length === 0 ? "unrelated" : "diverged";
}

/** Reads every value once and copies the lists, which the caller may change. */
function readBranchRequest(request: BranchRequest): ReadBranchRequest {
  const { head, target, isLimitedToCommits, observedLocalWork } = request;

  return {
    head,
    target,
    isLimitedToCommits: isLimitedToCommits === true,
    observedLocalWork: observedLocalWork && copyLocalWork(observedLocalWork),
  };
}

function copyLocalWork(localWork: LocalWork): LocalWork {
  const { staged, unstaged, untracked } = localWork;

  return {
    staged: [...staged],
    unstaged: [...unstaged],
    untracked: [...untracked],
  };
}

async function compareBranch(
  request: ReadBranchRequest,
  repository: Repository,
): Promise<Comparison | Clarification> {
  const currentBranch = await repository.findCurrentBranch();
  const written = request.head ?? currentBranch;
  if (written === undefined) {
    return { kind: "clarification", reason: "no-current-branch" };
  }

  const head = await selectBranch({ role: "head", written, repository });
  if (head.kind === "clarification") {
    return head;
  }

  const isCheckedOut = head.resolved.ref === currentBranch;
  const question = askAboutLocalWork(request, isCheckedOut);
  if (question !== undefined) {
    return question;
  }

  const branchPoint = await selectBranchPoint({
    head,
    namedTarget: request.target,
    repository,
  });
  if (branchPoint.kind === "clarification") {
    return branchPoint;
  }

  return {
    kind: "comparison",
    comparison: branchPoint.comparison,
    baseSource:
      request.target === undefined ? "inferred-target" : "named-target",
    baseRelation: "ancestor",
    revisions: [branchPoint.target, head],
    excludedLocalWork:
      request.observedLocalWork === undefined
        ? { kind: "not-inspected" }
        : { kind: "observed", localWork: request.observedLocalWork },
  };
}

/** A request for a branch can mean its uncommitted work too. */
function askAboutLocalWork(
  request: ReadBranchRequest,
  isCheckedOut: boolean,
): Clarification | undefined {
  const { isLimitedToCommits, observedLocalWork } = request;
  if (isLimitedToCommits) {
    return undefined;
  }
  if (observedLocalWork === undefined) {
    return isCheckedOut
      ? { kind: "clarification", reason: "unobserved-local-work" }
      : undefined;
  }

  return hasPaths(observedLocalWork)
    ? {
        kind: "clarification",
        reason: "local-work",
        localWork: observedLocalWork,
      }
    : undefined;
}

function hasPaths({ staged, unstaged, untracked }: LocalWork): boolean {
  return staged.length + unstaged.length + untracked.length > 0;
}

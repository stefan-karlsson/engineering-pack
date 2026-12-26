import { findAncestry } from "./findAncestry.ts";
import type { CommitPair, Repository } from "./Repository.ts";
import type { Clarification } from "./SelectionOutcome.ts";
import type { SelectedBranch } from "./selectRevision.ts";
import { selectTarget } from "./selectTarget.ts";

export interface SelectBranchPointInput {
  readonly head: SelectedBranch;
  /** Undefined when the target has to be worked out. */
  readonly namedTarget: string | undefined;
  readonly repository: Repository;
}

export interface BranchPoint {
  readonly kind: "branch-point";
  readonly comparison: CommitPair;
  readonly target: SelectedBranch;
}

/** Selects the commit where the head left the branch it will merge into. */
export async function selectBranchPoint(
  input: SelectBranchPointInput,
): Promise<BranchPoint | Clarification> {
  const { head, namedTarget, repository } = input;
  const target = await selectTarget({ named: namedTarget, head, repository });
  if (target.kind === "clarification") {
    return target;
  }

  const pair = {
    base: target.resolved.commitId,
    head: head.resolved.commitId,
  };
  const { ancestors, isComplete } = await findAncestry(pair, repository);
  // No common ancestor can be closer than one of the two commits.
  const isProven =
    ancestors.includes(pair.base) ||
    ancestors.includes(pair.head) ||
    isComplete;
  if (!isProven) {
    return {
      kind: "clarification",
      reason: "unproven-branch-point",
      possible: ancestors,
    };
  }

  const [base, ...others] = ancestors;
  if (base === undefined) {
    return { kind: "clarification", reason: "no-common-ancestor" };
  }
  if (others.length > 0) {
    return {
      kind: "clarification",
      reason: "several-common-ancestors",
      ancestors,
    };
  }

  return { kind: "branch-point", comparison: { ...pair, base }, target };
}

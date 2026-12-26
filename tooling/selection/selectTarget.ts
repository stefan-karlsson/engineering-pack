import type { Repository, TargetBranch, Upstream } from "./Repository.ts";
import type { Clarification } from "./SelectionOutcome.ts";
import { type SelectedBranch, selectBranch } from "./selectRevision.ts";

export interface SelectTargetInput {
  /** The target the developer named, if any. */
  readonly named: string | undefined;
  readonly head: SelectedBranch;
  readonly repository: Repository;
}

/**
 * Selects the branch the head will merge into. A named target wins. Otherwise
 * the default branch of each remote and the upstream of the head are the
 * evidence, and the target is known only when they clearly leave one branch.
 */
export async function selectTarget(
  input: SelectTargetInput,
): Promise<SelectedBranch | Clarification> {
  const { named, head, repository } = input;
  if (named !== undefined) {
    return selectBranch({ role: "target", written: named, repository });
  }

  const branch = head.resolved.ref;
  const upstream = await repository.findUpstream(branch);
  const defaults = await repository.listDefaultBranches();
  const evidence = listEvidence({ branch, upstream, defaults });
  const [target, ...others] = evidence;
  if (upstream.kind === "unclear" || others.length > 0) {
    return {
      kind: "clarification",
      reason: "unclear-target",
      head: head.written,
      evidence,
    };
  }
  if (target === undefined) {
    return {
      kind: "clarification",
      reason: "missing-target",
      head: head.written,
    };
  }

  return selectBranch({ role: "target", written: target, repository });
}

function listEvidence(input: {
  readonly branch: string;
  readonly upstream: Upstream;
  readonly defaults: readonly TargetBranch[];
}): readonly string[] {
  const { branch, upstream, defaults } = input;
  const single = upstream.kind === "single" ? [upstream.branch] : [];
  // `origin/feature` is the pushed copy of `feature`, not its target. A custom
  // fetch setting can store that copy under any name.
  const copies = new Set([
    branch,
    ...[...single, ...defaults]
      .filter(({ branchName }) => branch === `refs/heads/${branchName}`)
      .map(({ ref }) => ref),
  ]);
  const targets = [...defaults, ...single]
    .map(({ ref }) => ref)
    .filter((ref) => !copies.has(ref));
  const settings = upstream.kind === "unclear" ? upstream.settings : [];

  return [...new Set([...targets, ...settings])];
}

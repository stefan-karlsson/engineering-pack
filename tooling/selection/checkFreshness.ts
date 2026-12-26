import type { CommitId } from "./CommitId.ts";
import type { CommitPair, Repository, ResolvedRevision } from "./Repository.ts";
import { parseRevision } from "./Revision.ts";
import type {
  Clarification,
  SelectedChange,
  SelectedRevision,
} from "./SelectionOutcome.ts";
import { selectBranchPoint } from "./selectBranchPoint.ts";
import { selectBranch, selectRevision } from "./selectRevision.ts";

export interface CheckFreshnessInput {
  readonly change: SelectedChange;
  readonly repository: Repository;
}

export type StaleReason =
  | {
      /** A branch no longer points where it did at selection. */
      readonly kind: "moved";
      readonly role: SelectedRevision["role"];
      readonly ref: string;
      readonly from: CommitId;
      /** Undefined when the ref is gone. */
      readonly to: CommitId | undefined;
    }
  | {
      /** The same request now selects other branches, tips or commits. */
      readonly kind: "selects-another-change";
      readonly comparison: CommitPair;
    }
  | {
      /** The same request now needs an answer first. */
      readonly kind: "needs-an-answer";
      readonly question: Clarification;
    };

/** What the check saw. `current` says nothing about later moves. */
export type Freshness =
  | { readonly kind: "current" }
  | { readonly kind: "stale"; readonly reasons: readonly StaleReason[] };

interface NewSelection {
  readonly kind: "new-selection";
  readonly comparison: CommitPair;
  readonly revisions: readonly SelectedRevision[];
}

/**
 * Checks a selected change again. Each branch must still point to the commit it
 * did, and the names the developer wrote must still lead to the same branches,
 * tips and base. A pinned revision is never looked up again.
 *
 * The branches are read once more at the end, which catches most moves during
 * the check. This is not a lock: a branch that moves after its last reading
 * still counts as current, until the next check.
 */
export async function checkFreshness(
  input: CheckFreshnessInput,
): Promise<Freshness> {
  for (const listReasons of [listMoves, listNewAnswers, listMoves]) {
    const reasons = await listReasons(input);
    if (reasons.length > 0) {
      return { kind: "stale", reasons };
    }
  }

  return { kind: "current" };
}

async function listMoves(
  input: CheckFreshnessInput,
): Promise<readonly StaleReason[]> {
  const { change, repository } = input;
  const checked = await Promise.all(
    change.revisions.map(
      async ({ role, resolved }): Promise<readonly StaleReason[]> => {
        if (resolved.kind === "pinned") {
          return [];
        }

        const { ref, tip: from } = resolved;
        const to = await repository.findTip(ref);

        return to === from ? [] : [{ kind: "moved", role, ref, from, to }];
      },
    ),
  );

  return checked.flat();
}

async function listNewAnswers(
  input: CheckFreshnessInput,
): Promise<readonly StaleReason[]> {
  const { change } = input;
  const again =
    change.baseSource === "explicit"
      ? await selectRangeAgain(input)
      : await selectBranchAgain(input);
  if (again.kind === "clarification") {
    return [{ kind: "needs-an-answer", question: again }];
  }

  const { comparison, revisions } = again;
  const isSame =
    comparison.base === change.comparison.base &&
    comparison.head === change.comparison.head &&
    change.revisions.every(({ role, resolved }) =>
      isSameRevision(resolved, findRevision(revisions, role).resolved),
    );

  return isSame ? [] : [{ kind: "selects-another-change", comparison }];
}

async function selectRangeAgain(
  input: CheckFreshnessInput,
): Promise<NewSelection | Clarification> {
  const { change, repository } = input;
  const found = await Promise.all(
    change.revisions.map((revision) =>
      revision.resolved.kind === "pinned"
        ? revision
        : selectRevision({
            role: revision.role,
            written: toNameForCheck(revision),
            repository,
          }),
    ),
  );
  const question = found.find((each) => each.kind === "clarification");
  if (question !== undefined) {
    return question;
  }

  const revisions = found.filter((each) => each.kind === "revision");

  return {
    kind: "new-selection",
    comparison: {
      base: findRevision(revisions, "base").resolved.commitId,
      head: findRevision(revisions, "head").resolved.commitId,
    },
    revisions,
  };
}

async function selectBranchAgain(
  input: CheckFreshnessInput,
): Promise<NewSelection | Clarification> {
  const { change, repository } = input;
  const head = await selectBranch({
    role: "head",
    written: toNameForCheck(findRevision(change.revisions, "head")),
    repository,
  });
  if (head.kind === "clarification") {
    return head;
  }

  const branchPoint = await selectBranchPoint({
    head,
    namedTarget:
      change.baseSource === "named-target"
        ? toNameForCheck(findRevision(change.revisions, "target"))
        : undefined,
    repository,
  });

  return branchPoint.kind === "clarification"
    ? branchPoint
    : {
        kind: "new-selection",
        comparison: branchPoint.comparison,
        revisions: [branchPoint.target, head],
      };
}

/**
 * Keeps the name as written, so a new second meaning is noticed. HEAD stands
 * for the branch it was on, so a later checkout does not change the request.
 */
function toNameForCheck({ written, resolved }: SelectedRevision): string {
  return resolved.kind === "moving" && parseRevision(written)?.name === "HEAD"
    ? `${resolved.ref}${resolved.steps}`
    : written;
}

function isSameRevision(
  before: ResolvedRevision,
  now: ResolvedRevision,
): boolean {
  if (before.kind === "pinned" || now.kind === "pinned") {
    return before.kind === now.kind && before.commitId === now.commitId;
  }

  // A detached HEAD may since be on a branch at the same commit.
  return (
    before.tip === now.tip && (before.ref === now.ref || before.ref === "HEAD")
  );
}

function findRevision(
  revisions: readonly SelectedRevision[],
  role: SelectedRevision["role"],
): SelectedRevision {
  const revision = revisions.find((each) => each.role === role);
  if (revision === undefined) {
    throw new Error(`A selected change has no ${role}.`);
  }

  return revision;
}

import type { MovingRevision, Repository } from "./Repository.ts";
import { isReservedName, parseRevision } from "./Revision.ts";
import type { Clarification, SelectedRevision } from "./SelectionOutcome.ts";

export interface SelectRevisionInput {
  readonly role: SelectedRevision["role"];
  /** The name as the developer wrote it. */
  readonly written: string;
  readonly repository: Repository;
}

export interface SelectedBranch extends SelectedRevision {
  readonly resolved: MovingRevision;
}

/** Finds the one commit a name means, or returns what to ask. */
export async function selectRevision(
  input: SelectRevisionInput,
): Promise<SelectedRevision | Clarification> {
  const { role, written, repository } = input;
  const revision = parseRevision(written);
  if (revision === undefined) {
    return { kind: "clarification", reason: "unreadable-revision", written };
  }

  if (isReservedName(revision)) {
    return { kind: "clarification", reason: "reserved-name", written };
  }

  const matches = await repository.resolveRevision(revision);
  const [resolved, ...others] = matches;
  if (resolved === undefined) {
    return { kind: "clarification", reason: "unknown-revision", written };
  }
  if (others.length > 0) {
    return {
      kind: "clarification",
      reason: "several-matches",
      written,
      matches,
    };
  }

  return { kind: "revision", role, written, resolved };
}

/** Accepts the tip of a branch only. A tag, a commit or `main~1` is a question. */
export async function selectBranch(
  input: SelectRevisionInput,
): Promise<SelectedBranch | Clarification> {
  const selected = await selectRevision(input);
  if (selected.kind === "clarification") {
    return selected;
  }

  const { resolved } = selected;
  const isBranch =
    resolved.kind === "moving" &&
    resolved.ref !== "HEAD" &&
    resolved.steps === "";

  return isBranch
    ? { ...selected, resolved }
    : {
        kind: "clarification",
        reason: "not-a-branch",
        written: input.written,
      };
}

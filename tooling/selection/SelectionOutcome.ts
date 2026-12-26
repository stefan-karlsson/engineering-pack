import type { CommitId } from "./CommitId.ts";
import type {
  ChangedFile,
  CommitPair,
  LocalWork,
  ResolvedRevision,
} from "./Repository.ts";

/** An explicit base and head. It is compared exactly as written. */
export interface RangeRequest {
  readonly kind: "range";
  readonly base: string;
  readonly head: string;
}

/** The work on a branch since it left the branch it will merge into. */
export interface BranchRequest {
  readonly kind: "branch";
  /** The branch to review. The checked-out branch when left out. */
  readonly head?: string;
  /** The branch it will merge into. Worked out only when there is one answer. */
  readonly target?: string;
  /** True once the developer has asked for the committed work only. */
  readonly isLimitedToCommits?: boolean;
  /**
   * What the caller saw in the checkout of this branch, if it has a safe way to
   * look. This package never looks. The question and the result both use this
   * one observation.
   */
  readonly observedLocalWork?: LocalWork;
}

export type ChangeRequest = RangeRequest | BranchRequest;

/** One revision the selection depends on, as written and as resolved. */
export interface SelectedRevision {
  readonly kind: "revision";
  readonly role: "base" | "target" | "head";
  readonly written: string;
  readonly resolved: ResolvedRevision;
}

/**
 * How the base of an explicit range relates to its head. Anything other than
 * `ancestor` means the comparison can also show work that only the base has.
 * It is `unknown` when the repository may lack the commits that would tell.
 */
export type BaseRelation =
  "ancestor" | "descendant" | "diverged" | "unrelated" | "unknown";

/** Uncommitted work is never in a comparison. This says what is known of it. */
export type ExcludedLocalWork =
  | { readonly kind: "not-inspected" }
  | { readonly kind: "observed"; readonly localWork: LocalWork };

/** What decided the base: the developer, or the branch the head merges into. */
export type BaseSource = "explicit" | "named-target" | "inferred-target";

export interface SelectedChange {
  readonly kind: "selected";
  readonly comparison: CommitPair;
  readonly baseSource: BaseSource;
  readonly baseRelation: BaseRelation;
  readonly revisions: readonly SelectedRevision[];
  /** Empty when the two commits hold the same files. */
  readonly changedFiles: readonly ChangedFile[];
  readonly excludedLocalWork: ExcludedLocalWork;
}

/** The request can mean more than one change, or none. Ask the developer. */
export type Clarification = { readonly kind: "clarification" } & (
  | { readonly reason: "unreadable-revision"; readonly written: string }
  | { readonly reason: "reserved-name"; readonly written: string }
  | { readonly reason: "unknown-revision"; readonly written: string }
  | {
      readonly reason: "several-matches";
      readonly written: string;
      readonly matches: readonly ResolvedRevision[];
    }
  | { readonly reason: "not-a-branch"; readonly written: string }
  | { readonly reason: "no-current-branch" }
  | { readonly reason: "local-work"; readonly localWork: LocalWork }
  | { readonly reason: "unobserved-local-work" }
  | { readonly reason: "missing-target"; readonly head: string }
  | {
      readonly reason: "unclear-target";
      readonly head: string;
      /** The branches and settings that point to a target. */
      readonly evidence: readonly string[];
    }
  | {
      /** Old commits were missing, so a closer common ancestor may be too. */
      readonly reason: "unproven-branch-point";
      readonly possible: readonly CommitId[];
    }
  | { readonly reason: "no-common-ancestor" }
  | {
      readonly reason: "several-common-ancestors";
      readonly ancestors: readonly CommitId[];
    }
  | { readonly reason: "nothing-committed" }
);

export type SelectionOutcome = SelectedChange | Clarification;

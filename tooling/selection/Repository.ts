import type { CommitId } from "./CommitId.ts";
import type { Revision } from "./Revision.ts";

/** A commit named by a branch or by a detached HEAD, which can move. */
export interface MovingRevision {
  readonly kind: "moving";
  /** A full ref name such as `refs/heads/main`, or `HEAD` when detached. */
  readonly ref: string;
  /** The commit the ref itself pointed to. */
  readonly tip: CommitId;
  /** Steps back from the tip, such as `~2`, or empty text. */
  readonly steps: string;
  /** The commit after the steps back. */
  readonly commitId: CommitId;
}

/** A commit named by its id or by a tag. It stays the same commit. */
export interface PinnedRevision {
  readonly kind: "pinned";
  readonly commitId: CommitId;
  /** The full ref name of the tag, when a tag named the commit. */
  readonly tag?: string;
}

export type ResolvedRevision = MovingRevision | PinnedRevision;

/** A branch that another branch may be meant to merge into. */
export interface TargetBranch {
  /** The full ref name, such as `refs/remotes/origin/main`. */
  readonly ref: string;
  /** The name of the branch in its own repository, such as `main`. */
  readonly branchName: string;
}

/**
 * What a branch is set to merge from. It is `unclear` when there are several
 * settings, or one that leads to no branch in this repository.
 */
export type Upstream =
  | { readonly kind: "none" }
  | { readonly kind: "single"; readonly branch: TargetBranch }
  | { readonly kind: "unclear"; readonly settings: readonly string[] };

/** Paths with work that is not committed. */
export interface LocalWork {
  readonly staged: readonly string[];
  readonly unstaged: readonly string[];
  readonly untracked: readonly string[];
}

/** A file that this repository holds. Its content is the blob, not the checkout. */
export interface StoredFile {
  readonly kind: "file";
  /** `100755` for a program, `120000` for a link, whose content is its target. */
  readonly mode: string;
  readonly blobId: string;
}

/**
 * A submodule. It names a commit in another repository, so this one does not
 * hold its files. A review can report the pointer only.
 */
export interface SubmodulePointer {
  readonly kind: "submodule";
  readonly commitId: string;
}

export type CommittedEntry = StoredFile | SubmodulePointer;

/** `before` is undefined for a new entry, `after` for a deleted one. */
export interface ChangedFile {
  readonly path: string;
  readonly before: CommittedEntry | undefined;
  readonly after: CommittedEntry | undefined;
}

export interface CommitPair {
  readonly base: CommitId;
  readonly head: CommitId;
}

/**
 * Everything the selection asks of a repository. No method changes it, and none
 * looks at the index or the checkout.
 */
export interface Repository {
  /**
   * Returns every commit the revision can mean: none, one, or several. Knows
   * branches, tags, commit ids and HEAD. When Git itself reads the name as yet
   * another commit, that commit is one of the meanings.
   */
  resolveRevision(revision: Revision): Promise<readonly ResolvedRevision[]>;
  /** Returns the commit of exactly this full ref name, or of `HEAD`. */
  findTip(ref: string): Promise<CommitId | undefined>;
  /** Returns the full ref name, or undefined for a detached HEAD. */
  findCurrentBranch(): Promise<string | undefined>;
  /** Returns the default branch of each remote, as last fetched. */
  listDefaultBranches(): Promise<readonly TargetBranch[]>;
  /** Reads which branch the given branch is set to merge from. */
  findUpstream(branch: string): Promise<Upstream>;
  /**
   * Returns the closest common ancestors that the repository holds, more than
   * one after a criss-cross.
   */
  listCommonAncestors(pair: CommitPair): Promise<readonly CommitId[]>;
  /**
   * Returns false when old commits are missing or may be, as in a shallow
   * clone. A closer common ancestor may then be missing too.
   */
  hasFullHistory(): Promise<boolean>;
  /** Compares the stored files of two commits. */
  listChangedFiles(pair: CommitPair): Promise<readonly ChangedFile[]>;
}

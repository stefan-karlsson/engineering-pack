import { createHash } from "node:crypto";

import { type CommitId, parseCommitId } from "../CommitId.ts";
import type {
  ChangedFile,
  LocalWork,
  MovingRevision,
  Repository,
  ResolvedRevision,
  TargetBranch,
  Upstream,
} from "../Repository.ts";

export const mainRef = "refs/remotes/origin/main";
export const featureRef = "refs/heads/pinned-clips";

export const originMain: TargetBranch = { ref: mainRef, branchName: "main" };
export const originRelease: TargetBranch = {
  ref: "refs/remotes/origin/release",
  branchName: "release",
};

export const cleanWork: LocalWork = { staged: [], unstaged: [], untracked: [] };
export const dirtyWork: LocalWork = {
  staged: ["feed.sql"],
  unstaged: ["feed.sql"],
  untracked: ["notes.txt"],
};

const changedFeed: ChangedFile = {
  path: "feed.sql",
  before: { kind: "file", mode: "100644", blobId: toCommitId("old feed") },
  after: { kind: "file", mode: "100644", blobId: toCommitId("new feed") },
};

/** What a repository answers. A test may change it to act out later work. */
export interface RepositoryAnswers {
  /** The meanings of each revision, by its text. */
  revisions: Record<string, readonly ResolvedRevision[]>;
  tips: Record<string, CommitId | undefined>;
  currentBranch: string | undefined;
  defaultBranches: readonly TargetBranch[];
  upstream: Upstream;
  commonAncestors: readonly CommitId[];
  hasFullHistory: boolean;
  changedFiles: readonly ChangedFile[];
}

/** Makes a commit id from a readable name. */
export function toCommitId(name: string): CommitId {
  const id = parseCommitId(createHash("sha1").update(name).digest("hex"));
  if (id === undefined) {
    throw new Error("A SHA-1 digest is always a commit id.");
  }

  return id;
}

export function createBranch(ref: string, commit: string): MovingRevision {
  const tip = toCommitId(commit);

  return { kind: "moving", ref, tip, steps: "", commitId: tip };
}

/**
 * Answers for an invented clip feed: `pinned-clips` left `main` at `split`,
 * and both have moved on since. It holds answers only and works nothing out.
 */
export function createAnswers(
  changes: Partial<RepositoryAnswers> = {},
): RepositoryAnswers {
  const main = createBranch(mainRef, "main");
  const feature = createBranch(featureRef, "pinned");

  return {
    revisions: {
      [mainRef]: [main],
      "origin/main": [main],
      [featureRef]: [feature],
      "pinned-clips": [feature],
      v1: [
        { kind: "pinned", commitId: toCommitId("first"), tag: "refs/tags/v1" },
      ],
      [toCommitId("pinned")]: [
        { kind: "pinned", commitId: toCommitId("pinned") },
      ],
    },
    tips: {
      [mainRef]: toCommitId("main"),
      [featureRef]: toCommitId("pinned"),
    },
    currentBranch: featureRef,
    defaultBranches: [originMain],
    upstream: { kind: "none" },
    commonAncestors: [toCommitId("split")],
    hasFullHistory: true,
    changedFiles: [changedFeed],
    ...changes,
  };
}

export function createAnsweringRepository(
  answers: RepositoryAnswers,
): Repository {
  return {
    resolveRevision: async ({ name, steps }) =>
      answers.revisions[`${name}${steps}`] ?? [],
    findTip: async (ref) => answers.tips[ref],
    findCurrentBranch: async () => answers.currentBranch,
    listDefaultBranches: async () => answers.defaultBranches,
    findUpstream: async () => answers.upstream,
    listCommonAncestors: async () => answers.commonAncestors,
    hasFullHistory: async () => answers.hasFullHistory,
    listChangedFiles: async () => answers.changedFiles,
  };
}

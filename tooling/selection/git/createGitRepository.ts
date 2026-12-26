import { type CommitId, parseCommitId } from "../CommitId.ts";
import type { ChangedFile, CommitPair, Repository } from "../Repository.ts";
import {
  createGitQuestions,
  type GitQuestions,
  toLine,
  toLines,
} from "./GitQuestions.ts";
import { findUpstream, listDefaultBranches } from "./listTargetBranches.ts";
import { parseChangedFiles } from "./parseChangedFiles.ts";
import {
  findCurrentBranch,
  findTip,
  resolveRevision,
} from "./resolveRevision.ts";

export interface CreateGitRepositoryOptions {
  /** Milliseconds that one Git command may take, from 1 to 600 000. */
  readonly timeLimit?: number;
}

const defaultTimeLimit = 30_000;

/** Reads the committed work of a repository through the installed Git. */
export function createGitRepository(
  folder: string,
  { timeLimit = defaultTimeLimit }: CreateGitRepositoryOptions = {},
): Repository {
  return createRepository(createGitQuestions({ folder, timeLimit }));
}

/** Turns answers from Git into answers for the selection rules. */
export function createRepository(git: GitQuestions): Repository {
  return {
    resolveRevision: (revision) => resolveRevision(git, revision),
    findTip: (ref) => findTip(git, ref),
    findCurrentBranch: () => findCurrentBranch(git),
    listDefaultBranches: () => listDefaultBranches(git),
    findUpstream: (branch) => findUpstream(git, branch),
    listCommonAncestors: (pair) => listCommonAncestors(git, pair),
    hasFullHistory: () => hasFullHistory(git),
    listChangedFiles: (pair) => listChangedFiles(git, pair),
  };
}

async function listCommonAncestors(
  git: GitQuestions,
  { base, head }: CommitPair,
): Promise<readonly CommitId[]> {
  const lines = toLines(await git.find("merge-base", "--all", base, head));

  return lines.map(parseCommitId).filter((id) => id !== undefined);
}

/**
 * Trusts Git's own reading of the list of cut commits, whatever its spelling.
 * Any shallow clone counts as incomplete, wherever it was cut.
 */
async function hasFullHistory(git: GitQuestions): Promise<boolean> {
  const answer = await git.ask("rev-parse", "--is-shallow-repository");

  return toLine(answer) === "false";
}

async function listChangedFiles(
  git: GitQuestions,
  { base, head }: CommitPair,
): Promise<readonly ChangedFile[]> {
  const output = await git.ask(
    "diff-tree",
    "-r",
    "-z",
    "--raw",
    "--no-abbrev",
    "--no-ext-diff",
    "--no-renames",
    "--no-relative",
    "--ignore-submodules=none",
    base,
    head,
    // Without this, a file named after a commit id makes the ids ambiguous.
    "--",
  );

  return parseChangedFiles(output);
}

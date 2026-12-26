import { realpath, stat } from "node:fs/promises";
import { createGitQuestions } from "../selection/git/GitQuestions.ts";
import {
  type ChangeRequest,
  type Clarification,
  checkFreshness,
  createGitRepository,
  type Freshness,
  type Repository,
  type SelectedChange,
  selectChange,
} from "../selection/index.ts";
import {
  ReviewEvidenceError,
  type ReviewFile,
  readChanges,
} from "./readChanges.ts";

export interface PrepareReviewInput {
  readonly folder: string;
  readonly request: ChangeRequest;
  /** Supplied by the requester through a trusted channel, outside the change. */
  readonly requirements: readonly string[];
  readonly packVersion: string;
  readonly packDigest: string;
  readonly runtimeVersion: string;
  readonly route: ReviewRoute;
  readonly hasSessionLimit: boolean;
}

export type ReviewRoute = "explicit" | "direct" | "delegated";

interface RepositoryIdentity {
  readonly gitDirectory: string;
  readonly device: string;
  readonly inode: string;
}

export interface ReviewInput {
  readonly repository: RepositoryIdentity;
  readonly change: SelectedChange;
  readonly requirements: readonly string[];
  readonly packVersion: string;
  readonly packDigest: string;
  readonly runtimeVersion: string;
  readonly settings: {
    readonly route: ReviewRoute;
    readonly permissionMode: "dontAsk";
    readonly settingSources: "project";
    readonly reviewerTools: readonly string[];
    readonly hasSessionLimit: boolean;
  };
  readonly files: readonly ReviewFile[];
}

export type PreparedReview =
  | { readonly kind: "clarification"; readonly question: Clarification }
  | { readonly kind: "blocked"; readonly reason: string }
  | {
      readonly kind: "prepared";
      readonly input: ReviewInput;
      readonly finish: () => Promise<ReviewFreshness>;
    };

export type ReviewFreshness =
  Freshness | { readonly kind: "blocked"; readonly reason: string };

interface PreparedRecheck {
  readonly text: string;
  readonly check: () => Promise<ReviewFreshness>;
}

const preparedRechecks = new WeakMap<ReviewInput, PreparedRecheck>();

export async function prepareReview(
  options: PrepareReviewInput,
): Promise<PreparedReview> {
  const {
    folder,
    request,
    packVersion,
    packDigest,
    runtimeVersion,
    route,
    hasSessionLimit,
  } = options;
  const requirements = [...options.requirements];
  if (
    requirements.length === 0 ||
    requirements.some((requirement) => !requirement.trim())
  ) {
    return {
      kind: "blocked",
      reason: "Supply approved requirements before selecting a review.",
    };
  }

  const repository = createGitRepository(folder);
  try {
    const identity = await identifyRepository(folder);
    const change = await selectChange({ repository, request });
    if (change.kind === "clarification") {
      return { kind: "clarification", question: change };
    }

    const files = await readChanges(folder, change.changedFiles);
    const input: ReviewInput = {
      repository: identity,
      change,
      requirements,
      packVersion,
      packDigest,
      runtimeVersion,
      settings: {
        route,
        permissionMode: "dontAsk",
        settingSources: "project",
        reviewerTools: ["Glob", "Grep", "Read"],
        hasSessionLimit,
      },
      files,
    };
    const snapshot = structuredClone(input);
    const binding = {
      text: JSON.stringify(snapshot),
      check: () => verifyFreshness({ folder, repository, input: snapshot }),
    };
    const freshness = await binding.check();
    if (freshness.kind !== "current") {
      return {
        kind: "blocked",
        reason:
          "The repository or selected revisions changed during preparation.",
      };
    }

    preparedRechecks.set(input, binding);
    return {
      kind: "prepared",
      input,
      finish: () => recheckPreparedReview(input),
    };
  } catch (error) {
    return {
      kind: "blocked",
      reason:
        error instanceof ReviewEvidenceError
          ? error.message
          : "Cannot establish repository identity or resolve its commits. Check the trusted repository and the requested revisions.",
    };
  }
}

export async function recheckPreparedReview(
  input: ReviewInput,
): Promise<ReviewFreshness> {
  const binding = preparedRechecks.get(input);
  if (!binding || binding.text !== JSON.stringify(input)) {
    return {
      kind: "blocked",
      reason: "The input does not match a registered review preparation.",
    };
  }

  const freshness = await binding.check();
  if (binding.text !== JSON.stringify(input)) {
    return {
      kind: "blocked",
      reason: "The prepared input changed during its freshness check.",
    };
  }

  return freshness;
}

interface VerifyFreshnessInput {
  readonly folder: string;
  readonly repository: Repository;
  readonly input: ReviewInput;
}

async function verifyFreshness({
  folder,
  repository,
  input,
}: VerifyFreshnessInput): Promise<ReviewFreshness> {
  try {
    const identity = await identifyRepository(folder);
    const expected = input.repository;
    if (
      identity.gitDirectory !== expected.gitDirectory ||
      identity.device !== expected.device ||
      identity.inode !== expected.inode
    ) {
      return { kind: "blocked", reason: "The repository identity changed." };
    }

    return await checkFreshness({ change: input.change, repository });
  } catch {
    return {
      kind: "blocked",
      reason: "The repository or its revisions could not be rechecked.",
    };
  }
}

async function identifyRepository(folder: string): Promise<RepositoryIdentity> {
  const git = createGitQuestions({ folder, timeLimit: 30_000 });
  const bytes = await git.ask("rev-parse", "--absolute-git-dir");
  const answer = new TextDecoder("utf-8", {
    fatal: true,
    ignoreBOM: true,
  }).decode(bytes);
  if (
    !answer.startsWith("/") ||
    !answer.endsWith("\n") ||
    answer.slice(0, -1).includes("\n")
  ) {
    throw new Error("Git did not identify one absolute directory.");
  }
  const directory = answer.slice(0, -1);
  const gitDirectory = await realpath(directory);
  const { dev, ino } = await stat(gitDirectory, { bigint: true });
  return { gitDirectory, device: String(dev), inode: String(ino) };
}

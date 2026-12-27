import { realpath, stat } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import type { ReviewCheck } from "../review/assessEvidence.ts";
import {
  ReviewEvidenceError,
  type ReviewFile,
  readChanges,
} from "../review/readChanges.ts";
import {
  createRepositoryContextReader,
  type RepositoryEvidence,
} from "../review/readRepositoryContext.ts";
import { describeConflicts } from "../review/sourceSelection.ts";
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
  CheckPlan,
  describeContextProblem,
  ReviewContext,
} from "./reviewContext.ts";

export interface PrepareReviewInput {
  readonly folder: string;
  readonly request: ChangeRequest;
  readonly context: ReviewContext;
  readonly checks: readonly ReviewCheck[];
}

export type ReviewRoute = "explicit" | "direct" | "delegated";

interface RepositoryIdentity {
  readonly gitDirectory: string;
  readonly device: string;
  readonly inode: string;
}

export interface ReviewInput extends ReviewContext, RepositoryEvidence {
  readonly repository: RepositoryIdentity;
  readonly change: SelectedChange;
  readonly checks: readonly ReviewCheck[];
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
  readonly snapshot: ReviewInput;
  readonly check: () => Promise<ReviewFreshness>;
}

const Paths = z.array(z.string());
const PrepareOptions = z.object({
  folder: z
    .string()
    .min(1)
    .refine((value) => !value.includes("\\0")),
  request: z.discriminatedUnion("kind", [
    z.strictObject({
      kind: z.literal("range"),
      base: z.string(),
      head: z.string(),
    }),
    z.strictObject({
      kind: z.literal("branch"),
      head: z.string().optional(),
      target: z.string().optional(),
      isLimitedToCommits: z.boolean().optional(),
      observedLocalWork: z
        .strictObject({ staged: Paths, unstaged: Paths, untracked: Paths })
        .optional(),
    }),
  ]),
  context: z.unknown(),
  checks: z.unknown(),
});
const preparedRechecks = new WeakMap<ReviewInput, PreparedRecheck>();

export async function prepareReview(
  options: PrepareReviewInput,
): Promise<PreparedReview> {
  try {
    const {
      folder,
      request,
      context: suppliedContext,
      checks: suppliedChecks,
    } = PrepareOptions.parse(options);
    const context = ReviewContext.safeParse(suppliedContext);
    if (!context.success) {
      return { kind: "blocked", reason: describeContextProblem(context.error) };
    }
    const checks = CheckPlan.safeParse(suppliedChecks);
    if (!checks.success) {
      return {
        kind: "blocked",
        reason:
          "Supply a check plan with distinct names and explicit required flags.",
      };
    }

    const conflict = describeConflicts(context.data.sourceSelection);
    if (conflict) {
      return { kind: "blocked", reason: conflict };
    }

    const repository = createGitRepository(folder);
    const identity = await identifyRepository(folder);
    const change = await selectChange({
      repository,
      request: toChangeRequest(request),
    });
    if (change.kind === "clarification") {
      return { kind: "clarification", question: change };
    }

    const readContext = createRepositoryContextReader(folder);
    const repositoryEvidence = await readContext({
      change,
      sourceSelection: context.data.sourceSelection,
    });
    const files = await readChanges(folder, change.changedFiles);
    const input: ReviewInput = {
      ...context.data,
      repository: identity,
      change,
      checks: checks.data,
      files,
      ...repositoryEvidence,
    };
    const snapshot = structuredClone(input);
    const binding = {
      snapshot,
      check: () => verifyFreshness({ folder, repository, input: snapshot }),
    };
    const freshness = await binding.check();
    if (freshness.kind === "blocked") {
      return freshness;
    }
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
          : "Check the request shape, trusted repository and requested revisions before preparing the review.",
    };
  }
}

export function findPreparedSnapshot(
  input: ReviewInput,
): ReviewInput | undefined {
  const binding = preparedRechecks.get(input);

  return binding && matchesPreparation(binding, input)
    ? structuredClone(binding.snapshot)
    : undefined;
}

export async function recheckPreparedReview(
  input: ReviewInput,
): Promise<ReviewFreshness> {
  const binding = preparedRechecks.get(input);
  if (!binding || !matchesPreparation(binding, input)) {
    return {
      kind: "blocked",
      reason:
        "The serialized review input no longer matches a registered review preparation. Prepare the review again.",
    };
  }

  const freshness = await binding.check();
  if (!matchesPreparation(binding, input)) {
    return {
      kind: "blocked",
      reason:
        "The prepared input changed during its freshness check. Prepare the review again.",
    };
  }

  return freshness;
}

function toChangeRequest(
  request: z.infer<typeof PrepareOptions>["request"],
): ChangeRequest {
  if (request.kind === "range") {
    return request;
  }
  const { head, target, isLimitedToCommits, observedLocalWork } = request;

  return {
    kind: "branch",
    ...(head === undefined ? {} : { head }),
    ...(target === undefined ? {} : { target }),
    ...(isLimitedToCommits === undefined ? {} : { isLimitedToCommits }),
    ...(observedLocalWork === undefined ? {} : { observedLocalWork }),
  };
}

function matchesPreparation(binding: PreparedRecheck, input: ReviewInput) {
  try {
    return isDeepStrictEqual(binding.snapshot, input);
  } catch {
    return false;
  }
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
      return {
        kind: "blocked",
        reason:
          "The repository identity changed. Select the comparison in the trusted repository again.",
      };
    }

    const repositoryEvidence = await createRepositoryContextReader(folder)({
      change: input.change,
      sourceSelection: input.sourceSelection,
    });
    if (
      !isDeepStrictEqual(
        repositoryEvidence.repositoryContext,
        input.repositoryContext,
      )
    ) {
      return {
        kind: "blocked",
        reason:
          "Approved repository context changed. Prepare the review again.",
      };
    }

    if (
      !isDeepStrictEqual(
        repositoryEvidence.supportingEvidence,
        input.supportingEvidence,
      )
    ) {
      return {
        kind: "blocked",
        reason:
          "Supporting evidence or its coverage changed. Prepare the review again.",
      };
    }

    return await checkFreshness({ change: input.change, repository });
  } catch (error) {
    return {
      kind: "blocked",
      reason:
        error instanceof ReviewEvidenceError
          ? error.message
          : "The repository or its revisions could not be rechecked. Restore access to the trusted repository and repeat the check.",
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

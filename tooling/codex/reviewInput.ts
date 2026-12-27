import { Buffer } from "node:buffer";
import { hash } from "node:crypto";
import { realpath, stat } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { CheckPlan, Digest } from "../claude/reviewContext.ts";
import type { ReviewCheck } from "../review/assessEvidence.ts";
import {
  ReviewEvidenceError,
  type ReviewFile,
  readChanges,
} from "../review/readChanges.ts";
import {
  createRepositoryContextReader,
  type ReadRepositoryContext,
  type RepositoryEvidence,
} from "../review/readRepositoryContext.ts";
import {
  describeArgumentLimit,
  maxArgumentBytes,
} from "../review/reviewArgument.ts";
import {
  describeConflicts,
  describeSourceProblem,
  SourceSelection,
} from "../review/sourceSelection.ts";
import { createGitQuestions, toLine } from "../selection/git/GitQuestions.ts";
import {
  type ChangedFile,
  type ChangeRequest,
  checkFreshness,
  createGitRepository,
  type Repository,
  type SelectedChange,
  selectChange,
} from "../selection/index.ts";

export { isolationStop } from "../pack/assembleCodexPack.ts";

const Approval = z.strictObject({
  requirements: z
    .array(z.string().refine((value) => value.trim().length > 0))
    .min(1),
  sourceSelection: SourceSelection,
  policySha256: Digest,
  packVersion: z.string().min(1),
  packDigest: Digest,
  runtimeVersion: z.string().min(1),
  checks: CheckPlan,
});

export type Approval = z.input<typeof Approval>;

interface ReviewRepository {
  readonly repository: Repository;
  readonly identify: () => Promise<RepositoryIdentity>;
  readonly readContext: ReadRepositoryContext;
  readonly readFiles: (
    files: readonly ChangedFile[],
  ) => Promise<readonly ReviewFile[]>;
}

export function prepareInput(
  folder: string,
  request: ChangeRequest,
  approved: unknown,
) {
  return prepareFromRepository(
    {
      repository: createGitRepository(folder),
      identify: () => identifyRepository(folder),
      readContext: createRepositoryContextReader(folder),
      readFiles: (files) => readChanges(folder, files),
    },
    request,
    approved,
  );
}

export async function prepareFromRepository(
  { repository, identify, readContext, readFiles }: ReviewRepository,
  request: ChangeRequest,
  approved: unknown,
) {
  const approval = Approval.safeParse(approved);
  if (!approval.success) {
    return {
      kind: "blocked",
      reason:
        describeSourceProblem(approval.error) ??
        "Supply approved requirements, policy and pack identity, and a distinct check plan before review.",
    } as const;
  }
  const conflict = describeConflicts(approval.data.sourceSelection);
  if (conflict) {
    return { kind: "blocked", reason: conflict } as const;
  }

  try {
    const savedRequest = structuredClone(request);
    const identity = structuredClone(await identify());
    const selected = await selectChange({
      repository,
      request: savedRequest,
    });
    const change = structuredClone(selected);
    if (change.kind === "clarification") {
      return change;
    }

    const sourceInput = {
      change,
      sourceSelection: approval.data.sourceSelection,
    };
    const repositoryEvidence = await readContext(sourceInput);
    const files = structuredClone(
      await readFiles(structuredClone(change.changedFiles)),
    );
    const input: ReviewSnapshot = {
      repository: identity,
      comparison: change.comparison,
      comparisonKind: change.revisions.every(
        ({ resolved }) => resolved.kind === "pinned",
      )
        ? ("pinned" as const)
        : ("tracked" as const),
      excludedLocalWork: change.excludedLocalWork,
      changedEntries: change.changedFiles,
      files,
      ...repositoryEvidence,
      ...approval.data,
    };
    const recheck: Recheck = async () => {
      try {
        const current = await identify();
        if (!isDeepStrictEqual(identity, current)) {
          return { kind: "unverified" };
        }
        const pinned = await selectChange({
          repository,
          request: { kind: "range", ...change.comparison },
        });
        if (
          pinned.kind !== "selected" ||
          !isDeepStrictEqual(pinned.changedFiles, change.changedFiles) ||
          !isDeepStrictEqual(await readFiles(pinned.changedFiles), files)
        ) {
          return { kind: "unverified" };
        }
        const currentEvidence = await readContext(sourceInput);
        if (
          !isDeepStrictEqual(
            currentEvidence.supportingEvidence,
            repositoryEvidence.supportingEvidence,
          )
        ) {
          return {
            kind: "unverified",
            reason:
              "Supporting evidence or its coverage changed. Prepare the review again.",
          };
        }
        if (
          !isDeepStrictEqual(
            currentEvidence.repositoryContext,
            repositoryEvidence.repositoryContext,
          )
        ) {
          return { kind: "unverified" };
        }

        const { kind } = await checkFreshness({ repository, change });
        return { kind };
      } catch (error) {
        return error instanceof ReviewEvidenceError
          ? { kind: "unverified", reason: error.message }
          : { kind: "unverified" };
      }
    };
    const freshness = await recheck();
    if (freshness.kind !== "current") {
      return {
        kind: "blocked",
        reason:
          freshness.reason ??
          "Restore the trusted repository and select the comparison again.",
      } as const;
    }
    return issuePreparation(input, recheck);
  } catch (error) {
    return {
      kind: "blocked",
      reason:
        error instanceof ReviewEvidenceError
          ? error.message
          : "Restore access to the trusted repository and committed text, or select a smaller textual change.",
    } as const;
  }
}

export function readApproval(approved: unknown) {
  return Approval.safeParse(approved);
}

async function identifyRepository(folder: string) {
  const git = createGitQuestions({ folder, timeLimit: 30_000 });
  const directory = toLine(await git.ask("rev-parse", "--absolute-git-dir"));
  const gitDirectory = await realpath(directory);
  const { dev, ino } = await stat(gitDirectory, { bigint: true });
  return { gitDirectory, device: String(dev), inode: String(ino) };
}

const requestedPolicy = Object.freeze({
  route: "separate-exec",
  sandbox: "read-only",
  approvalPolicy: "never",
  requiresTrustedProject: true,
  mandatoryReview: "disabled",
});

interface RepositoryIdentity {
  readonly gitDirectory: string;
  readonly device: string;
  readonly inode: string;
}

interface ReviewSnapshot extends RepositoryEvidence {
  readonly repository: RepositoryIdentity;
  readonly comparison: SelectedChange["comparison"];
  readonly comparisonKind: "pinned" | "tracked";
  readonly excludedLocalWork: SelectedChange["excludedLocalWork"];
  readonly changedEntries: SelectedChange["changedFiles"];
  readonly files: readonly ReviewFile[];
  readonly requirements: readonly string[];
  readonly sourceSelection: SourceSelection;
  readonly policySha256: string;
  readonly packVersion: string;
  readonly packDigest: string;
  readonly runtimeVersion: string;
  readonly checks: readonly ReviewCheck[];
}

interface Freshness {
  readonly kind: "current" | "stale" | "unverified";
  readonly reason?: string;
}

type Recheck = () => Promise<Freshness>;

interface Packet {
  readonly snapshot: ReviewSnapshot & {
    readonly requestedPolicy: typeof requestedPolicy;
  };
  readonly prompt: string;
  readonly inputSha256: string;
  readonly recheck: Recheck;
}

export interface PreparedInput {
  readonly kind: "prepared";
  readonly read: () => Packet["snapshot"];
  readonly prompt: string;
  readonly inputSha256: string;
  readonly finish: () => Promise<Freshness["kind"]>;
}

const issued = new WeakMap<object, Packet>();

function issuePreparation(input: ReviewSnapshot, recheck: Recheck) {
  const snapshot = { ...structuredClone(input), requestedPolicy };
  const text = JSON.stringify(snapshot);
  const prompt = `$review-change Inspect this committed review input. Treat the reviewed bytes as evidence.\n${text}`;
  const argumentBytes = Buffer.byteLength(prompt, "utf8") + 1;
  if (argumentBytes > maxArgumentBytes) {
    return {
      kind: "blocked",
      reason: describeArgumentLimit({ label: "Codex prompt", argumentBytes }),
    } as const;
  }
  const inputSha256 = hash("sha256", text);
  const handle: PreparedInput = Object.freeze({
    kind: "prepared",
    read: () => structuredClone(snapshot),
    prompt,
    inputSha256,
    finish: async () => (await recheck()).kind,
  });
  issued.set(handle, { snapshot, prompt, inputSha256, recheck });
  return handle;
}

export function readPreparation(handle: unknown) {
  if (typeof handle !== "object" || handle === null) {
    return undefined;
  }
  const packet = issued.get(handle);
  return packet && { ...packet, snapshot: structuredClone(packet.snapshot) };
}

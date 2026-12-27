import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { parseCommitId } from "../selection/CommitId.ts";
import {
  createGitQuestions,
  type GitQuestions,
  toFields,
  toLine,
} from "../selection/git/GitQuestions.ts";
import type { ChangedFile } from "../selection/index.ts";

export interface ReviewFile {
  readonly path: string;
  readonly before?: string;
  readonly after?: string;
}

const maxEvidenceBytes = 96 * 1024;
const maxChangedFiles = 100;

export class ReviewEvidenceError extends Error {}

export class CommittedTextTooLarge extends ReviewEvidenceError {
  readonly byteLength: number;

  constructor(byteLength: number, message: string) {
    super(message);
    this.byteLength = byteLength;
  }
}

export async function readChanges(
  folder: string,
  changes: readonly ChangedFile[],
): Promise<readonly ReviewFile[]> {
  if (changes.length > maxChangedFiles) {
    throw new ReviewEvidenceError(
      `The range changes more than ${maxChangedFiles} files. Select a smaller committed range.`,
    );
  }

  const git = createGitQuestions({ folder, timeLimit: 30_000 });
  const files: ReviewFile[] = [];
  let remaining = maxEvidenceBytes;
  for (const { path, before, after } of changes) {
    const sides = await Promise.all(
      [before, after].map(async (entry) => {
        if (entry === undefined || entry.kind === "submodule") {
          return undefined;
        }

        const text = await readCommittedText(git, {
          blobId: entry.blobId,
          path,
        });
        remaining -= Buffer.byteLength(text);
        return text;
      }),
    );
    if (remaining < 0) {
      throw new ReviewEvidenceError(
        `Committed text exceeds ${maxEvidenceBytes} bytes before serialization. Select a smaller committed range.`,
      );
    }

    const [oldText, newText] = sides;
    files.push({
      path,
      ...(oldText !== undefined && { before: oldText }),
      ...(newText !== undefined && { after: newText }),
    });
  }

  return files;
}

interface CommittedPath {
  readonly revision: string;
  readonly path: string;
}

const regularBlob = /^100(?:644|755) blob (?<id>[0-9a-f]+)$/u;

export async function findCommittedBlob(
  git: GitQuestions,
  input: CommittedPath,
): Promise<string | undefined> {
  const { revision, path } = input;
  const entries = toFields(
    await git.ask(
      "--literal-pathspecs",
      "ls-tree",
      "--full-tree",
      "-z",
      revision,
      "--",
      path,
    ),
  );
  const entry = entries.length === 1 ? entries.at(0) : undefined;
  const separator = entry?.indexOf("\t") ?? -1;

  return entry && separator >= 0 && entry.slice(separator + 1) === path
    ? regularBlob.exec(entry.slice(0, separator))?.groups?.id
    : undefined;
}

interface BlobIdentity {
  readonly blobId: string;
  readonly path: string;
  readonly byteLimit?: number;
}

export async function readCommittedText(
  git: GitQuestions,
  input: BlobIdentity,
): Promise<string> {
  const { blobId, path, byteLimit = maxEvidenceBytes } = input;
  const id = parseCommitId(blobId);
  if (!id) {
    throw new ReviewEvidenceError(
      `Committed content for ${JSON.stringify(path)} has no full object ID.`,
    );
  }
  const bytes = await readBlob(git, { blobId: id, path, byteLimit });
  const actual = createHash(id.length === 40 ? "sha1" : "sha256")
    .update(`blob ${bytes.length}\0`)
    .update(bytes)
    .digest("hex");
  if (actual !== id) {
    throw new ReviewEvidenceError(
      `Committed content for ${JSON.stringify(path)} does not match ${id}. Verify the object database before reviewing.`,
    );
  }

  return decodeText(bytes, path);
}

async function readBlob(
  git: GitQuestions,
  input: Required<BlobIdentity>,
): Promise<Buffer> {
  const { blobId, path, byteLimit } = input;
  try {
    const size = toLine(await git.ask("cat-file", "-s", blobId));
    if (!/^\d+$/u.test(size)) {
      throw new ReviewEvidenceError(
        `The size of the committed blob for ${JSON.stringify(path)} could not be established. Verify the object database before reviewing.`,
      );
    }

    const byteLength = Number(size);
    if (byteLength > byteLimit) {
      throw new CommittedTextTooLarge(
        byteLength,
        `The blob for ${JSON.stringify(path)} exceeds the ${byteLimit}-byte evidence limit. Select a smaller textual range.`,
      );
    }

    return await git.ask("cat-file", "blob", blobId);
  } catch (cause) {
    if (cause instanceof ReviewEvidenceError) {
      throw cause;
    }
    throw new ReviewEvidenceError(
      `Cannot read committed blob ${blobId} for ${JSON.stringify(path)}. Check the object database and restore unavailable objects from an approved copy.`,
      { cause },
    );
  }
}

function decodeText(bytes: Buffer, path: string): string {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      bytes,
    );
  } catch (cause) {
    throw new ReviewEvidenceError(
      `The blob for ${JSON.stringify(path)} is not UTF-8. Supply separate approved evidence or select a textual range.`,
      { cause },
    );
  }
  if (text.includes("\0")) {
    throw new ReviewEvidenceError(
      `Binary content in ${JSON.stringify(path)} requires separate approved evidence. Select a textual range for this proof.`,
    );
  }

  return text;
}

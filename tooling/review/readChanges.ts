import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { parseCommitId } from "../selection/CommitId.ts";
import {
  createGitQuestions,
  type GitQuestions,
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

interface BlobIdentity {
  readonly blobId: string;
  readonly path: string;
}

export async function readCommittedText(
  git: GitQuestions,
  input: BlobIdentity,
): Promise<string> {
  const { blobId, path } = input;
  const id = parseCommitId(blobId);
  if (!id) {
    throw new ReviewEvidenceError(
      `Committed content for ${JSON.stringify(path)} has no full object ID.`,
    );
  }
  const bytes = await readBlob(git, { blobId: id, path });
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
  { blobId: id, path }: BlobIdentity,
): Promise<Buffer> {
  try {
    const size = toLine(await git.ask("cat-file", "-s", id));
    if (!/^\d+$/u.test(size) || Number(size) > maxEvidenceBytes) {
      throw new ReviewEvidenceError(
        `The blob for ${JSON.stringify(path)} exceeds the ${maxEvidenceBytes}-byte evidence limit or its size could not be established. Select a smaller textual range.`,
      );
    }

    return await git.ask("cat-file", "blob", id);
  } catch (cause) {
    if (cause instanceof ReviewEvidenceError) {
      throw cause;
    }
    throw new ReviewEvidenceError(
      `Cannot read committed blob ${id} for ${JSON.stringify(path)}. Check the object database and restore unavailable objects from an approved copy.`,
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

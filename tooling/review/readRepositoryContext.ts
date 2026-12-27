import { Buffer } from "node:buffer";
import { hash } from "node:crypto";
import { createGitQuestions } from "../selection/git/GitQuestions.ts";
import type { SelectedChange } from "../selection/index.ts";
import {
  findCommittedBlob,
  ReviewEvidenceError,
  readCommittedText,
} from "./readChanges.ts";
import {
  readSupportingEvidence,
  type SupportingEvidence,
} from "./readSupportingEvidence.ts";
import type { SourceSelection } from "./sourceSelection.ts";

interface RepositoryContextInput {
  readonly change: SelectedChange;
  readonly sourceSelection: SourceSelection;
}

export type ReadRepositoryContext = (
  input: RepositoryContextInput,
) => Promise<RepositoryEvidence>;

export interface RepositoryEvidence {
  readonly repositoryContext: readonly RepositoryContextSource[];
  readonly supportingEvidence: SupportingEvidence;
}

interface RepositoryContextSource {
  readonly kind: SourceSelection["repository"][number]["kind"];
  readonly path: string;
  readonly revision: string;
  readonly blobId: string;
  readonly contentSha256: string;
  readonly text: string;
  readonly hasProposedEdit: boolean;
}

const maxContextBytes = 96 * 1024;

export function createRepositoryContextReader(
  folder: string,
): ReadRepositoryContext {
  const git = createGitQuestions({ folder, timeLimit: 30_000 });

  return async (input) => {
    const { change, sourceSelection } = input;
    const { base } = change.comparison;
    const changed = new Set(change.changedFiles.map(({ path }) => path));
    const sources: RepositoryContextSource[] = [];
    let remaining = maxContextBytes;
    for (const { kind, path } of sourceSelection.repository) {
      const blobId = await findCommittedBlob(git, { revision: base, path });
      if (!blobId) {
        const headEdit = changed.has(path)
          ? " The proposed edit cannot supply its own approval."
          : "";
        throw new ReviewEvidenceError(
          `Required ${kind} ${JSON.stringify(path)} is missing or is not a regular file at ${base}.${headEdit}`,
        );
      }

      const text = await readCommittedText(git, { blobId, path });
      if (text.trim().length === 0) {
        throw new ReviewEvidenceError(
          `Required ${kind} ${JSON.stringify(path)} is empty at ${base}.`,
        );
      }
      remaining -= Buffer.byteLength(text);
      if (remaining < 0) {
        throw new ReviewEvidenceError(
          "Approved repository context exceeds the evidence limit.",
        );
      }
      sources.push({
        kind,
        path,
        revision: base,
        blobId,
        contentSha256: hash("sha256", text),
        text,
        hasProposedEdit: changed.has(path),
      });
    }

    const supportingEvidence = await readSupportingEvidence(git, input);

    return { repositoryContext: sources, supportingEvidence };
  };
}

export function toSourceCoverage(sources: readonly RepositoryContextSource[]) {
  return {
    approved: sources.map(({ text: _text, ...source }) => source),
    excluded:
      "Only listed base sources supply repository authority. The diff may show edits to other sources and proposed policy. Checkout and index text are excluded.",
  };
}

import { Buffer } from "node:buffer";
import { hash } from "node:crypto";
import { createGitQuestions, toFields } from "../selection/git/GitQuestions.ts";
import type { SelectedChange } from "../selection/index.ts";
import { ReviewEvidenceError, readCommittedText } from "./readChanges.ts";
import type { SourceSelection } from "./sourceSelection.ts";

interface RepositoryContextInput {
  readonly change: SelectedChange;
  readonly sourceSelection: SourceSelection;
}

export type ReadRepositoryContext = (
  input: RepositoryContextInput,
) => Promise<readonly RepositoryContextSource[]>;

interface RepositoryContextSource {
  readonly kind: SourceSelection["repository"][number]["kind"];
  readonly path: string;
  readonly revision: string;
  readonly blobId: string;
  readonly contentSha256: string;
  readonly text: string;
  readonly hasProposedEdit: boolean;
}

const regularBlob = /^100(?:644|755) blob (?<id>[0-9a-f]+)$/u;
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
      const entries = toFields(
        await git.ask(
          "--literal-pathspecs",
          "ls-tree",
          "--full-tree",
          "-z",
          base,
          "--",
          path,
        ),
      );
      const entry = entries.length === 1 ? entries.at(0) : undefined;
      const separator = entry?.indexOf("\t") ?? -1;
      const blobId =
        entry && separator >= 0 && entry.slice(separator + 1) === path
          ? regularBlob.exec(entry.slice(0, separator))?.groups?.id
          : undefined;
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

    return sources;
  };
}

export function toSourceCoverage(sources: readonly RepositoryContextSource[]) {
  return {
    approved: sources.map(({ text: _text, ...source }) => source),
    excluded:
      "Only listed base sources supply repository authority. The diff may show edits to other sources and proposed policy. Checkout and index text are excluded.",
  };
}

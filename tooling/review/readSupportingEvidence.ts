import { Buffer } from "node:buffer";
import { hash } from "node:crypto";
import type { GitQuestions } from "../selection/git/GitQuestions.ts";
import type { SelectedChange } from "../selection/index.ts";
import {
  CommittedTextTooLarge,
  findCommittedBlob,
  ReviewEvidenceError,
  readCommittedText,
} from "./readChanges.ts";
import type { SourceSelection } from "./sourceSelection.ts";

type Selection = NonNullable<SourceSelection["supporting"]>;
type Reference = Selection["references"][number];

type SupportingFile = Reference & {
  readonly revision: string;
  readonly blobId: string;
  readonly contentSha256: string;
};

type SupportingEntry =
  | (SupportingFile & { readonly kind: "included"; readonly text: string })
  | (Reference & {
      readonly kind: "unavailable";
      readonly revision: string;
      readonly detail: string;
    });

export interface SupportingEvidence {
  readonly status: "unselected" | "provided" | "incomplete";
  readonly entries: readonly SupportingEntry[];
  readonly gaps: readonly string[];
}

interface SupportingInput {
  readonly change: SelectedChange;
  readonly sourceSelection: SourceSelection;
}

const maxSupportingBytes = 24 * 1024;

export async function readSupportingEvidence(
  git: GitQuestions,
  input: SupportingInput,
): Promise<SupportingEvidence> {
  const { change, sourceSelection } = input;
  const selection = sourceSelection.supporting;
  if (!selection) {
    return { status: "unselected", entries: [], gaps: [] };
  }

  const revision = change.comparison.head;
  const changedPaths = new Set(change.changedFiles.map(({ path }) => path));
  const entries: SupportingEntry[] = [];
  let remaining = maxSupportingBytes;
  for (const reference of selection.references) {
    const { path, changedPath } = reference;
    if (!changedPaths.has(changedPath)) {
      throw new ReviewEvidenceError(
        `Supporting path ${JSON.stringify(path)} names changedPath ${JSON.stringify(changedPath)}, which is outside the changed paths in the comparison. Name a changed path that this file helps explain.`,
      );
    }
    if (changedPaths.has(path)) {
      throw new ReviewEvidenceError(
        `Supporting path ${JSON.stringify(path)} is already a changed file in the comparison. Use the changed-file evidence for this path.`,
      );
    }

    const entry = await readSupportingFile(git, {
      reference,
      revision,
      remaining,
    });
    if (entry.kind === "included") {
      remaining -= Buffer.byteLength(entry.text);
    }
    entries.push(entry);
  }

  const hasGaps =
    selection.gaps.length > 0 ||
    entries.some(({ kind }) => kind === "unavailable");

  return {
    status: hasGaps ? "incomplete" : "provided",
    entries,
    gaps: selection.gaps,
  };
}

interface ReadSupportingFileInput {
  readonly reference: Reference;
  readonly revision: string;
  readonly remaining: number;
}

async function readSupportingFile(
  git: GitQuestions,
  input: ReadSupportingFileInput,
): Promise<SupportingEntry> {
  const { reference, revision, remaining } = input;
  const { path } = reference;
  const unavailable = { ...reference, revision, kind: "unavailable" } as const;
  const blobId = await findCommittedBlob(git, { revision, path });
  if (!blobId) {
    return { ...unavailable, detail: "No regular file at the selected head." };
  }

  try {
    const text = await readCommittedText(git, {
      blobId,
      path,
      byteLimit: remaining,
    });
    if (!text.trim()) {
      return { ...unavailable, detail: "The selected file is empty." };
    }

    return {
      ...reference,
      kind: "included",
      revision,
      blobId,
      contentSha256: hash("sha256", text),
      text,
    };
  } catch (error) {
    if (error instanceof CommittedTextTooLarge) {
      return {
        ...unavailable,
        detail: `This file is ${error.byteLength} bytes. The supporting evidence limit is 24 KiB (${maxSupportingBytes} bytes), with ${remaining} bytes remaining. Select smaller unchanged files and record resulting gaps.`,
      };
    }
    if (error instanceof ReviewEvidenceError) {
      return { ...unavailable, detail: error.message };
    }

    throw error;
  }
}

export interface SupportingCoverage
  extends Omit<SupportingEvidence, "entries"> {
  readonly entries: readonly (
    | Omit<Extract<SupportingEntry, { kind: "included" }>, "text">
    | Extract<SupportingEntry, { kind: "unavailable" }>
  )[];
  readonly scope: string;
}

export function toSupportingCoverage(
  evidence: SupportingEvidence,
): SupportingCoverage {
  const { entries, ...coverage } = evidence;

  return {
    ...coverage,
    scope:
      "Only listed paths were checked. Further callers, tests and consumers may exist. Checkout and index text are excluded.",
    entries: entries.map((entry) => {
      if (entry.kind === "unavailable") {
        return entry;
      }

      const { text: _text, ...file } = entry;

      return file;
    }),
  };
}

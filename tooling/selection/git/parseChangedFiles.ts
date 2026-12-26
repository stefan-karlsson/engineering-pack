import type { ChangedFile, CommittedEntry } from "../Repository.ts";
import { toFields } from "./GitQuestions.ts";

const headerPattern =
  /^:(?<modeBefore>\d{6}) (?<modeAfter>\d{6}) (?<idBefore>[0-9a-f]+) (?<idAfter>[0-9a-f]+) [A-Z]\d*$/;

const missingMode = "000000";

const submoduleMode = "160000";

/**
 * Parses `git diff-tree --raw -z`: a header and a path for each file. Throws for
 * a path that is not UTF-8.
 */
export function parseChangedFiles(output: Buffer): readonly ChangedFile[] {
  const fields = toFields(output);

  return fields.flatMap((field, position) =>
    position % 2 === 0 ? [toChangedFile(field, fields[position + 1])] : [],
  );
}

function toChangedFile(header: string, path: string | undefined): ChangedFile {
  const groups = headerPattern.exec(header)?.groups;
  if (groups === undefined || path === undefined) {
    throw new Error(
      "Git listed a changed file in a form this code cannot read.",
    );
  }

  const {
    modeBefore = "",
    modeAfter = "",
    idBefore = "",
    idAfter = "",
  } = groups;

  return {
    path,
    before: toEntry(modeBefore, idBefore),
    after: toEntry(modeAfter, idAfter),
  };
}

function toEntry(mode: string, id: string): CommittedEntry | undefined {
  if (mode === missingMode) {
    return undefined;
  }

  return mode === submoduleMode
    ? { kind: "submodule", commitId: id }
    : { kind: "file", mode, blobId: id };
}

import type { Fault, Finding } from "./Finding.ts";
import type { ReviewFile } from "./readChanges.ts";
import type { RepositoryEvidence } from "./readRepositoryContext.ts";
import type { SourceSelection } from "./sourceSelection.ts";

export interface FindingBasis extends RepositoryEvidence {
  readonly comparison: { readonly base: string; readonly head: string };
  readonly files: readonly ReviewFile[];
  readonly requirements: readonly string[];
  readonly sourceSelection: Pick<SourceSelection, "requirements">;
}

type FileReference = Fault["location"];
type FileProblem =
  | "absent or unavailable text"
  | "wrong revision"
  | "line outside supplied text";

interface ReferenceProblem {
  readonly reference:
    | FileReference
    | Extract<Fault, { kind: "omission" }>["requirement"];
  readonly reason: FileProblem | "requirement not approved";
}

export interface UnresolvedFinding {
  readonly finding: Fault;
  readonly problems: readonly ReferenceProblem[];
}

interface BoundFindings {
  readonly findings: readonly Finding[];
  readonly unresolvedFindings: readonly UnresolvedFinding[];
}

interface EvidenceFile {
  readonly path: string;
  readonly revision: string;
  readonly text?: string | undefined;
}

export function bindFindings(
  proposals: readonly Finding[],
  basis: FindingBasis,
): BoundFindings {
  const findProblems = toFileReferenceChecker(basis);
  const findings: Finding[] = [];
  const unresolvedFindings: UnresolvedFinding[] = [];
  for (const finding of proposals) {
    if (finding.kind !== "defect" && finding.kind !== "omission") {
      findings.push(finding);
      continue;
    }

    const problems: ReferenceProblem[] = findProblems([
      finding.location,
      ...finding.references,
    ]);
    if (finding.kind === "omission") {
      const reason = findRequirementProblem(finding.requirement, basis);
      if (reason !== undefined) {
        problems.push({ reference: finding.requirement, reason });
      }
    }
    if (problems.length === 0) {
      findings.push(finding);
    } else {
      unresolvedFindings.push({ finding, problems });
    }
  }

  return { findings, unresolvedFindings };
}

type FileEvidence = Pick<FindingBasis, "comparison" | "files"> &
  Partial<RepositoryEvidence>;

export function toFileReferenceChecker(basis: FileEvidence) {
  const sources = readEvidenceFiles(basis);
  return (references: readonly FileReference[]) =>
    references.flatMap((reference) => {
      const reason = findFileProblem(reference, sources);
      return reason === undefined ? [] : [{ reference, reason }];
    });
}

function readEvidenceFiles(basis: FileEvidence): readonly EvidenceFile[] {
  return [
    ...basis.files.flatMap(({ path, before, after }) => [
      { path, revision: basis.comparison.base, text: before },
      { path, revision: basis.comparison.head, text: after },
    ]),
    ...(basis.repositoryContext ?? []),
    ...(basis.supportingEvidence?.entries.map((entry) => ({
      path: entry.path,
      revision: entry.revision,
      text: entry.kind === "included" ? entry.text : undefined,
    })) ?? []),
  ];
}

function findFileProblem(
  reference: FileReference,
  sources: readonly EvidenceFile[],
): FileProblem | undefined {
  const paths = sources.filter(({ path }) => path === reference.path);
  const versions = paths.filter(
    ({ revision }) => revision === reference.revision,
  );
  if (paths.length > 0 && versions.length === 0) {
    return "wrong revision";
  }

  const text = versions.find((file) => file.text !== undefined)?.text;
  if (text === undefined || text === "") {
    return "absent or unavailable text";
  }

  const lines = text.split("\n").length - Number(text.endsWith("\n"));
  return reference.line > lines ? "line outside supplied text" : undefined;
}

function findRequirementProblem(
  reference: Extract<Fault, { kind: "omission" }>["requirement"],
  basis: FindingBasis,
): ReferenceProblem["reason"] | undefined {
  if (reference.kind === "approved text") {
    const authority = basis.sourceSelection.requirements;
    return reference.source === authority.source &&
      reference.revision === authority.revision &&
      basis.requirements.includes(reference.text)
      ? undefined
      : "requirement not approved";
  }

  const requirements = basis.repositoryContext.filter(
    ({ kind }) => kind === "requirements" || kind === "contract",
  );
  if (!requirements.some(({ path }) => path === reference.location.path)) {
    return "requirement not approved";
  }

  return findFileProblem(reference.location, requirements);
}

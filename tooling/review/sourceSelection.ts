import { hash } from "node:crypto";
import { z } from "zod";

const Label = z.string().trim().min(1);
const RepositoryPath = z
  .string()
  .refine(
    (path) =>
      !path.includes("\\") &&
      !/\p{Cc}/u.test(path) &&
      path
        .split("/")
        .every((part) => part !== "" && part !== "." && part !== ".."),
  );
const RepositorySource = z.strictObject({
  path: RepositoryPath,
  kind: z.enum([
    "requirements",
    "glossary",
    "decision",
    "contract",
    "standard",
  ]),
});

const SupportingReference = z.strictObject({
  changedPath: RepositoryPath,
  path: RepositoryPath,
  role: z.enum(["caller", "test", "consumer"]),
  reason: Label.max(300),
});

const maxSupportingEntries = 12;

const SupportingSelection = z.strictObject({
  references: z
    .array(SupportingReference)
    .max(maxSupportingEntries, {
      error: ({ input }) =>
        `Supporting selection has ${input?.length ?? "too many"} references. Supply at most ${maxSupportingEntries} and record gaps for relevant references you omit.`,
    })
    .superRefine((references, context) => {
      const paths = new Set<string>();
      for (const { path } of references) {
        if (paths.has(path)) {
          context.addIssue({
            code: "custom",
            message: `Duplicate supporting path ${JSON.stringify(path)}. Supply one reference per path.`,
          });
        }
        paths.add(path);
      }
    })
    .readonly(),
  gaps: z
    .array(Label.max(300))
    .max(maxSupportingEntries, {
      error: ({ input }) =>
        `Supporting selection has ${input?.length ?? "too many"} gaps. Supply at most ${maxSupportingEntries} gap descriptions and keep all known gaps visible.`,
    })
    .readonly(),
});

export const SourceSelection = z.strictObject({
  requirements: z.strictObject({ source: Label, revision: Label }),
  repository: z
    .array(RepositorySource)
    .max(100)
    .superRefine((entries, context) => {
      const paths = new Set<string>();
      for (const { path } of entries) {
        if (paths.has(path)) {
          context.addIssue({
            code: "custom",
            message: `Conflicting source declarations for ${JSON.stringify(path)}.`,
          });
        }
        paths.add(path);
      }
    })
    .readonly(),
  supporting: SupportingSelection.optional(),
  conflicts: z.array(Label).readonly().optional(),
});

export type SourceSelection = z.infer<typeof SourceSelection>;

export function describeSourceProblem(error: z.ZodError): string | undefined {
  const issue = error.issues.find(
    ({ path }) => path.at(0) === "sourceSelection",
  );
  if (issue === undefined) {
    return undefined;
  }

  if (issue.path.at(1) === "supporting") {
    return describeSupportingProblem(issue);
  }
  if (issue.path.at(1) === "repository" && issue.path.at(3) === "path") {
    return "Supply a repository source path relative to the repository root, without control characters, empty segments, dot segments or backslashes.";
  }

  return issue.code === "custom" && issue.message.startsWith("Conflicting")
    ? issue.message
    : "Supply the approved requirements source and revision and a distinct inventory of required repository context.";
}

function describeSupportingProblem(
  issue: z.ZodError["issues"][number],
): string {
  if (
    (issue.code === "too_big" && issue.origin === "array") ||
    (issue.code === "custom" &&
      issue.message.startsWith("Duplicate supporting path "))
  ) {
    return issue.message;
  }

  const field = issue.path.at(4);
  if (field === "path" || field === "changedPath") {
    return `Supply a supporting ${field} relative to the repository root, without control characters, empty segments, dot segments or backslashes.`;
  }
  if (field === "role") {
    return "Use caller, test or consumer for the supporting role.";
  }
  if (field === "reason") {
    return "Supply a supporting reason of 1 to 300 Unicode code points after trimming.";
  }
  if (issue.path.at(2) === "gaps" && typeof issue.path.at(3) === "number") {
    return "Supply each supporting gap description as 1 to 300 Unicode code points after trimming.";
  }

  return "Supply a bounded supporting evidence selection with exact paths, roles, reasons and known gaps.";
}

export function describeConflicts(
  selection: SourceSelection | undefined,
): string | undefined {
  const conflicts = selection?.conflicts;
  if (conflicts && conflicts.length > 0) {
    return `Resolve the conflicting mandatory sources before preparing another review. ${conflicts.join("\n")}`;
  }

  return undefined;
}

export function toRequirementsIdentity(
  selection: SourceSelection,
  requirements: readonly string[],
) {
  return {
    ...selection.requirements,
    contentSha256: hash("sha256", JSON.stringify(requirements)),
  };
}

interface SourceBasis {
  readonly requirementsSourceSha256: string;
  readonly repositorySourcesSha256: string;
  readonly supportingSelectionSha256?: string;
}

export function toSourceBasis(selection: SourceSelection): SourceBasis {
  return {
    ...(selection.supporting && {
      supportingSelectionSha256: hash(
        "sha256",
        JSON.stringify(selection.supporting),
      ),
    }),
    requirementsSourceSha256: hash(
      "sha256",
      JSON.stringify(selection.requirements),
    ),
    repositorySourcesSha256: hash(
      "sha256",
      JSON.stringify([selection.repository, selection.conflicts ?? []]),
    ),
  };
}

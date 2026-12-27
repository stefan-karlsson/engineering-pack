import { hash } from "node:crypto";
import { z } from "zod";

const Label = z.string().trim().min(1);
const RepositoryPath = z
  .string()
  .refine(
    (path) =>
      !path.includes("\\") &&
      [...path].every(
        (character) => character >= " " && character !== "\u007f",
      ) &&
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

  return issue.code === "custom" && issue.message.startsWith("Conflicting")
    ? issue.message
    : "Supply the approved requirements source and revision and a distinct inventory of required repository context.";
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

export function toSourceBasis(selection: SourceSelection) {
  return {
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

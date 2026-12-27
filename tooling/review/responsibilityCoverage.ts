import { z } from "zod";
import { type FindingBasis, toFileReferenceChecker } from "./bindFindings.ts";
import { FileReference } from "./Finding.ts";

const Text = z.string().trim().min(1);
const Responsibility = z
  .strictObject({
    name: Text,
    changedPaths: z.array(z.string().min(1)).nonempty().readonly(),
  })
  .readonly();
const interaction = {
  between: z.tuple([Text, Text]).readonly(),
  effect: Text,
};
const Interaction = z
  .discriminatedUnion("kind", [
    z.strictObject({
      kind: z.literal("checked"),
      ...interaction,
      result: Text,
      references: z.array(FileReference).nonempty().readonly(),
    }),
    z.strictObject({
      kind: z.literal("unresolved"),
      ...interaction,
      nextStep: Text,
    }),
  ])
  .readonly();

export const ResponsibilityCoverage = z
  .strictObject({
    responsibilities: z.array(Responsibility).readonly(),
    interactions: z.array(Interaction).readonly(),
  })
  .readonly();

export type ResponsibilityCoverage = z.infer<typeof ResponsibilityCoverage>;

export function assessResponsibilityCoverage(
  coverage: ResponsibilityCoverage,
  basis: FindingBasis,
) {
  const { responsibilities, interactions } = coverage;
  const byName = new Map(responsibilities.map((part) => [part.name, part]));
  const changedPaths = new Set(basis.files.map(({ path }) => path));
  const coveredPaths = new Set(
    responsibilities.flatMap((part) => part.changedPaths),
  );
  const unassignedPaths = [...changedPaths].filter(
    (path) => !coveredPaths.has(path),
  );
  const unknownPaths = [...coveredPaths].filter(
    (path) => !changedPaths.has(path),
  );
  const findProblems = toFileReferenceChecker(basis);
  const findChangedReferenceProblems = toFileReferenceChecker({
    comparison: basis.comparison,
    files: basis.files,
  });
  const assessedInteractions = interactions.map((item) => {
    const [first, second] = item.between;
    const problems: string[] = [];
    if (first === second || !byName.has(first) || !byName.has(second)) {
      problems.push("Name two distinct responsibilities in this review.");
    }
    const referenceProblems =
      item.kind === "checked" ? findProblems(item.references) : [];
    if (item.kind === "checked") {
      const invalid = new Set(
        findChangedReferenceProblems(item.references).map(
          ({ reference }) => reference,
        ),
      );
      const changedReferences = item.references.filter(
        (reference) => !invalid.has(reference),
      );
      if (
        !hasDistinctLocations({
          references: changedReferences,
          firstPaths: byName.get(first)?.changedPaths ?? [],
          secondPaths: byName.get(second)?.changedPaths ?? [],
        })
      ) {
        problems.push(
          "Cite a distinct valid changed location for each responsibility.",
        );
      }
    }

    return { ...item, problems, referenceProblems };
  });
  const reconciledNames = new Set(
    interactions.flatMap(({ between }) => between),
  );
  const unreconciledResponsibilities = [...byName.keys()].filter(
    (name) => !reconciledNames.has(name),
  );
  const problems = [
    ...(byName.size < 2 ? ["Name at least two responsibilities."] : []),
    ...(byName.size !== responsibilities.length
      ? ["Use distinct responsibility names."]
      : []),
    ...(interactions.length === 0
      ? ["Record what was checked across responsibilities."]
      : []),
  ];
  const isComplete =
    problems.length === 0 &&
    unassignedPaths.length === 0 &&
    unknownPaths.length === 0 &&
    unreconciledResponsibilities.length === 0 &&
    assessedInteractions.every(
      (item) =>
        item.kind === "checked" &&
        item.problems.length === 0 &&
        item.referenceProblems.length === 0,
    );

  return {
    isComplete,
    responsibilities,
    interactions: assessedInteractions,
    problems,
    unassignedPaths,
    unknownPaths,
    unreconciledResponsibilities,
  };
}

interface DistinctLocationsInput {
  readonly references: readonly z.infer<typeof FileReference>[];
  readonly firstPaths: readonly string[];
  readonly secondPaths: readonly string[];
}

function hasDistinctLocations(input: DistinctLocationsInput) {
  const { references, firstPaths, secondPaths } = input;
  const first = references.find(({ path }) => firstPaths.includes(path));
  const second = references.find(({ path }) => secondPaths.includes(path));
  if (!first || !second) {
    return false;
  }
  if (first.path !== second.path || first.line !== second.line) {
    return true;
  }

  return references.some(
    ({ path, line }) =>
      (path !== first.path || line !== first.line) &&
      (firstPaths.includes(path) || secondPaths.includes(path)),
  );
}

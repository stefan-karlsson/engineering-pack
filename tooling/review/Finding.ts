import { hash } from "node:crypto";
import { z } from "zod";

const Text = z.string().trim().min(1);
const locationAndAction = {
  location: Text,
  impact: Text,
  nextStep: Text,
};
export const FileReference = z
  .strictObject({
    path: z.string().min(1),
    revision: z.string().min(1),
    line: z.int().positive(),
  })
  .readonly();

const RequirementReference = z
  .discriminatedUnion("kind", [
    z.strictObject({
      kind: z.literal("approved text"),
      source: Text,
      revision: Text,
      text: z.string().min(1),
    }),
    z.strictObject({
      kind: z.literal("repository"),
      location: FileReference,
    }),
  ])
  .readonly();

const fault = {
  ...locationAndAction,
  location: FileReference,
  references: z.array(FileReference).readonly(),
  severity: z.enum(["critical", "major", "minor"]),
  condition: Text,
  evidence: Text,
  counterexample: Text,
};

export const Finding = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("defect"), ...fault }),
  z.strictObject({
    kind: z.literal("omission"),
    ...fault,
    requirement: RequirementReference,
  }),
  z.strictObject({
    kind: z.literal("question"),
    ...locationAndAction,
    question: Text,
    isRequired: z.boolean(),
  }),
  z.strictObject({
    kind: z.literal("conditional concern"),
    ...locationAndAction,
    assumption: Text,
    isRequired: z.boolean(),
  }),
  z.strictObject({ kind: z.literal("suggestion"), ...locationAndAction }),
]);

export type Finding = Readonly<z.infer<typeof Finding>>;
export type Fault = Extract<Finding, { kind: "defect" | "omission" }>;

export function isBlockingFinding(finding: Finding): boolean {
  return (
    (finding.kind === "defect" || finding.kind === "omission") &&
    finding.severity !== "minor"
  );
}

export function needsEvidenceForVerdict(finding: Finding): boolean {
  return (
    (finding.kind === "question" || finding.kind === "conditional concern") &&
    finding.isRequired
  );
}

interface FindingIdentityInput {
  readonly inputSha256: string;
  readonly finding: Fault;
}

export function toFindingSha256(input: FindingIdentityInput): string {
  const { inputSha256, finding } = input;
  return hash(
    "sha256",
    JSON.stringify({ inputSha256, finding: Finding.parse(finding) }),
  );
}

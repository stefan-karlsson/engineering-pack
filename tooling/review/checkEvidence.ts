import { isDeepStrictEqual } from "node:util";
import { z } from "zod";

const NonBlank = z.string().refine((value) => value.trim().length > 0);
const Digest = z.string().regex(/^[0-9a-f]{64}$/);

export const CheckObligation = z
  .strictObject({
    name: NonBlank,
    isRequired: z.boolean(),
    mustPass: z.boolean().optional(),
    allowsUnrelatedFailure: z.boolean().optional(),
    relevantHeadChecks: z
      .array(NonBlank)
      .nonempty()
      .refine((names) => new Set(names).size === names.length)
      .transform((names) => names.toSorted())
      .readonly()
      .optional(),
  })
  .refine(({ isRequired, mustPass }) => isRequired || !mustPass);

export type CheckObligation = Readonly<z.infer<typeof CheckObligation>>;

export function hasEquivalentObligation(
  recorded: CheckObligation,
  current: CheckObligation,
): boolean {
  return (
    recorded.name === current.name &&
    recorded.isRequired === current.isRequired &&
    Boolean(recorded.mustPass) === Boolean(current.mustPass) &&
    Boolean(recorded.allowsUnrelatedFailure) ===
      Boolean(current.allowsUnrelatedFailure) &&
    isDeepStrictEqual(recorded.relevantHeadChecks, current.relevantHeadChecks)
  );
}

const run = {
  name: NonBlank,
  inputSha256: Digest,
  runId: NonBlank,
  source: z.enum(["observed", "supplied", "claimed"]),
  detail: NonBlank,
  revision: NonBlank.optional(),
  side: z.literal("base").optional(),
};
const FailureExplanation = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("reported finding"),
    findingSha256: Digest,
  }),
  z.strictObject({
    kind: z.literal("unrelated"),
    baselineRunId: NonBlank,
  }),
]);

const FailureEvidence = z.unknown().transform((value) => {
  if (value === undefined) {
    return undefined;
  }
  const parsed = FailureExplanation.safeParse(value);
  return parsed.success ? parsed.data : { kind: "invalid" as const };
});

export const CheckRun = z.discriminatedUnion("outcome", [
  z.strictObject({ ...run, outcome: z.literal("passed") }),
  z.strictObject({
    ...run,
    outcome: z.literal("failed"),
    failureEvidence: FailureEvidence.optional(),
    failureSha256: z
      .unknown()
      .transform((value) => Digest.safeParse(value).data)
      .optional(),
  }),
  z.strictObject({ ...run, outcome: z.literal("interrupted") }),
  z.strictObject({ ...run, outcome: z.literal("incomplete") }),
]);

export function observedOutcome(
  observation: Pick<z.infer<typeof CheckRun>, "source" | "outcome">,
) {
  return observation.source === "claimed" ? "claimed" : observation.outcome;
}

import { hash } from "node:crypto";
import { z } from "zod";
import type {
  CheckObservation,
  Observations,
  ReviewBasis,
  ReviewCheck,
} from "../review/assessEvidence.ts";

import { CheckObligation, CheckRun } from "../review/checkEvidence.ts";
import {
  describeSourceProblem,
  SourceSelection,
  toSourceBasis,
} from "../review/sourceSelection.ts";
import type { NativeInvocation } from "./nativeInvocation.ts";
import { ReviewSettings } from "./reviewSettings.ts";

const NonBlank = z.string().refine((value) => value.trim().length > 0);
export const Digest = z.string().regex(/^[0-9a-f]{64}$/);

export const ReviewContext = z.object({
  requirements: z.array(NonBlank).min(1),
  sourceSelection: SourceSelection,
  policySha256: Digest,
  packVersion: NonBlank,
  packDigest: Digest,
  runtimeVersion: NonBlank,
  settings: ReviewSettings,
});

export interface ReviewContext {
  readonly requirements: readonly string[];
  readonly sourceSelection: SourceSelection;
  readonly policySha256: string;
  readonly packVersion: string;
  readonly packDigest: string;
  readonly runtimeVersion: string;
  readonly settings: ReviewSettings;
}

export interface CurrentReviewContext {
  readonly context: ReviewContext;
  readonly checkPlan?: readonly ReviewCheck[] | undefined;
  readonly checks?: readonly CheckObservation[] | undefined;
  readonly nativeInvocation?: NativeInvocation | undefined;
}

export const CheckPlan = z
  .array(CheckObligation)
  .refine((plan) => hasDistinct(plan.map(({ name }) => name)))
  .transform((plan) =>
    plan.toSorted((first, second) =>
      first.name.localeCompare(second.name, "en"),
    ),
  );

const NamedObservation = z.object({
  name: NonBlank,
  side: z.unknown().optional(),
});
interface CurrentEvidence {
  readonly context?: ReviewContext | undefined;
  readonly checkPlan?: readonly ReviewCheck[] | undefined;
  readonly checks?: Observations | undefined;
  readonly nativeInvocation?: unknown;
  readonly problems: readonly string[];
}

type CurrentReader = () => Promise<CurrentReviewContext>;

export async function readCurrentEvidence(
  readCurrent: CurrentReader,
): Promise<CurrentEvidence> {
  const reading = await Promise.resolve()
    .then(readCurrent)
    .catch(() => undefined);
  if (!reading) {
    return {
      problems: ["Read current review evidence again from the trusted source."],
    };
  }

  const currentContext = readField(() => reading.context);
  const context =
    currentContext == null
      ? undefined
      : readField(() => ReviewContext.safeParse(currentContext));
  const plan = readField(() => CheckPlan.safeParse(reading.checkPlan));
  const checks = readField(() => parseObservations(reading.checks));

  return {
    context: context?.data,
    checkPlan: plan?.data,
    checks: checks ?? parseObservations(undefined),
    nativeInvocation: readField(() => reading.nativeInvocation),
    problems: [
      ...(context?.success
        ? []
        : [
            context
              ? describeContextProblem(context.error)
              : "Read the approved review context again from the trusted source.",
          ]),
      ...(plan?.success
        ? []
        : [
            "Supply the current check plan with distinct names and explicit required flags.",
          ]),
    ],
  };
}

function readField<Value>(read: () => Value): Value | undefined {
  try {
    return read();
  } catch {
    return undefined;
  }
}

export function describeContextProblem(error: z.ZodError): string {
  const unknown = error.issues.flatMap((issue) =>
    issue.code === "unrecognized_keys" ? issue.keys : [],
  );
  if (unknown.length > 0) {
    return `Unsupported effective review settings: ${unknown.map((key) => JSON.stringify(key)).join(", ")}. Verify the approved controls in the proof lab.`;
  }

  const sourceIssue = describeSourceProblem(error);
  if (sourceIssue) {
    return sourceIssue;
  }

  return error.issues.some(({ path }) => path.at(0) === "requirements")
    ? "Supply approved requirements as nonempty text before reviewing."
    : "Restore the complete approved launcher profile, including reviewer tools and session limits, and verify the policy and pack identity in the proof lab.";
}

export function parseObservations(value: unknown): Observations {
  if (!Array.isArray(value)) {
    return {
      sourceStatus: value === undefined ? "unavailable" : "malformed",
      entries: [],
      invalidNames: [],
      hasInvalidEntries: true,
      hasUnidentifiedEntries: true,
    };
  }
  const entries: CheckObservation[] = [];
  const invalidNames: string[] = [];
  const invalidBaseNames: string[] = [];
  for (const item of value) {
    const parsed = CheckRun.safeParse(item);
    if (parsed.success) {
      entries.push(parsed.data);
      continue;
    }
    const named = NamedObservation.safeParse(item);
    if (named.success) {
      const names =
        named.data.side === "base" ? invalidBaseNames : invalidNames;
      names.push(named.data.name);
    }
  }

  return {
    entries,
    invalidNames,
    ...(invalidBaseNames.length > 0 && { invalidBaseNames }),
    hasInvalidEntries: entries.length !== value.length,
    hasUnidentifiedEntries:
      entries.length + invalidNames.length + invalidBaseNames.length !==
      value.length,
  };
}

export function toReviewBasis(context: ReviewContext): ReviewBasis {
  const {
    requirements,
    sourceSelection,
    policySha256,
    packVersion,
    packDigest,
    runtimeVersion,
    settings,
  } = context;

  return {
    requirements,
    ...toSourceBasis(sourceSelection),
    policySha256,
    packVersion,
    packDigest,
    settingsSha256: hash("sha256", JSON.stringify([runtimeVersion, settings])),
  };
}

function hasDistinct(values: readonly string[]) {
  return new Set(values).size === values.length;
}

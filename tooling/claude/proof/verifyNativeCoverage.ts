import assert from "node:assert/strict";
import { isBlockingFinding } from "../../review/Finding.ts";
import { findNativeReply, handBackCheck } from "../nativeInvocation.ts";
import type { CurrentReviewContext } from "../reviewContext.ts";
import { finishReport } from "../reviewReport.ts";
import { log } from "./endpoint.ts";
import { projectCheck } from "./proofContext.ts";

interface VerifyNativeCoverageInput {
  readonly request: Parameters<typeof finishReport>[0];
  readonly hasBlocker: boolean;
}

export async function verifyNativeCoverage(
  input: VerifyNativeCoverageInput,
): Promise<void> {
  const { request, hasBlocker } = input;
  const current = await request.readCurrent();
  const native = findNativeReply(current.nativeInvocation);
  const plan = current.checkPlan;
  assert.ok(native && plan);
  const { checkPlan, checks, ...authority } = current;
  const variants = [
    {
      label: "plan omitted",
      reading: { ...authority, checks },
      affected: handBackCheck,
      planChange: "unverified",
    },
    {
      label: "plan undefined",
      reading: { ...current, checkPlan: undefined },
      affected: handBackCheck,
      planChange: "unverified",
    },
    {
      label: "native check removed",
      reading: {
        ...current,
        checkPlan: plan.filter(({ name }) => name !== handBackCheck),
      },
      affected: handBackCheck,
      planChange: "removed",
    },
    {
      label: "native check demoted",
      reading: {
        ...current,
        checkPlan: plan.map((check) =>
          check.name === handBackCheck
            ? { ...check, isRequired: false }
            : check,
        ),
      },
      affected: handBackCheck,
      planChange: "obligation-changed",
    },
    {
      label: "observations omitted",
      reading: { ...authority, checkPlan },
      affected: projectCheck,
      status: "missing",
    },
    {
      label: "observations undefined",
      reading: { ...current, checks: undefined },
      affected: projectCheck,
      status: "missing",
    },
    {
      label: "generic native observation",
      reading: { ...current, checks: [native.check] },
      affected: handBackCheck,
      status: "invalid",
    },
  ] satisfies readonly CoverageVariant[];

  for (const variant of variants) {
    await verifyVariant({ variant, request, hasBlocker });
  }
}

interface CoverageVariant {
  readonly label: string;
  readonly reading: CurrentReviewContext;
  readonly affected: string;
  readonly status?: "missing" | "invalid";
  readonly planChange?: "unverified" | "removed" | "obligation-changed";
}

interface VerifyVariantInput extends VerifyNativeCoverageInput {
  readonly variant: CoverageVariant;
}

async function verifyVariant({
  variant,
  request,
  hasBlocker,
}: VerifyVariantInput) {
  const report = await finishReport({
    ...request,
    readCurrent: () => Promise.resolve(variant.reading),
  });
  assert.equal(report.kind, "review", variant.label);
  assert.equal(report.evidence.applicability, "current", variant.label);
  assert.equal(report.evidence.checkCoverage, "incomplete", variant.label);
  assert.equal(
    report.result.verdict,
    hasBlocker ? "Changes requested" : "Inconclusive",
    variant.label,
  );
  assert.equal(
    report.evidence.currentFindings.some(isBlockingFinding),
    hasBlocker,
    variant.label,
  );
  const check = report.evidence.checks.find(
    ({ name }) => name === variant.affected,
  );
  assert.equal(check?.status, variant.status ?? "passed", variant.label);
  assert.equal(
    check?.planChange,
    variant.planChange ?? "unchanged",
    variant.label,
  );
  assert.ok(check?.nextStep?.includes(variant.affected), variant.label);
  log("native-coverage", { case: variant.label, report });
}

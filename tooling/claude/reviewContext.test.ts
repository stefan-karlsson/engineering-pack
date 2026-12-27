import assert from "node:assert/strict";
import { test } from "node:test";
import { recordNativeInvocation } from "./nativeInvocation.ts";
import {
  CheckPlan,
  parseObservations,
  ReviewContext,
  readCurrentEvidence,
} from "./reviewContext.ts";
import { toProofSettings } from "./reviewSettings.ts";

const digest = "a".repeat(64);
const context = {
  requirements: ["Exclude muted pins"],
  sourceSelection: {
    requirements: { source: "Offline fixture", revision: "1" },
    repository: [],
  },
  policySha256: digest,
  packVersion: "fixture",
  packDigest: digest,
  runtimeVersion: "fixture",
  settings: toProofSettings({
    route: "delegated",
    hasSessionLimit: false,
    allowsParentAgent: false,
  }),
} as const;
const good = {
  name: "Verify feed",
  inputSha256: digest,
  runId: "test",
  source: "supplied" as const,
  outcome: "passed",
  detail: "Fixture.",
} as const;

test("approved context projects out surrounding preparation fields", () => {
  const wider = {
    ...context,
    repository: { gitDirectory: "/wrong" },
    change: {},
  };

  assert.deepEqual(ReviewContext.parse(wider), context);
});

test("effective settings fail closed on unknown controls and unapproved tools", async () => {
  const wider = {
    ...context,
    settings: { ...context.settings, effectiveToolGrants: ["Write"] },
  };
  const result = await readCurrentEvidence(() =>
    Promise.resolve({ context: wider, checkPlan: [], checks: [] }),
  );
  const invalidTool = ReviewContext.safeParse({
    ...context,
    settings: { ...context.settings, reviewerTools: ["Write"] },
  });

  assert.equal(result.context, undefined);
  assert.match(result.problems.join(" "), /effectiveToolGrants/);
  assert.equal(invalidTool.success, false);
});

test("explicit review requires the entire restricted launch profile", () => {
  const settings = toProofSettings({
    route: "explicit",
    hasSessionLimit: true,
    allowsParentAgent: false,
  });
  const approved = ReviewContext.safeParse({ ...context, settings });
  const absentLimit = ReviewContext.safeParse({
    ...context,
    settings: { ...settings, hasSessionLimit: false },
  });
  const absentLaunch = ReviewContext.safeParse({
    ...context,
    settings: { ...settings, launch: undefined },
  });
  const absentTools = ReviewContext.safeParse({
    ...context,
    settings: {
      ...settings,
      launch: { ...settings.launch, sessionTools: undefined },
    },
  });
  const emptyReviewer = ReviewContext.safeParse({
    ...context,
    settings: { ...settings, reviewerTools: [] },
  });

  assert.equal(approved.success, true);
  assert.equal(absentLimit.success, false);
  assert.equal(absentLaunch.success, false);
  assert.equal(absentTools.success, false);
  assert.equal(emptyReviewer.success, false);
});

test("limited delegated review retains Agent for the parent only", () => {
  const settings = toProofSettings({
    route: "delegated",
    hasSessionLimit: true,
    allowsParentAgent: true,
  });
  const approved = ReviewContext.safeParse({ ...context, settings });
  const misplacedAgent = ReviewContext.safeParse({
    ...context,
    settings: { ...settings, reviewerTools: settings.launch.sessionTools },
  });
  const missingAgent = ReviewContext.safeParse({
    ...context,
    settings: toProofSettings({
      route: "delegated",
      hasSessionLimit: true,
      allowsParentAgent: false,
    }),
  });

  assert.equal(approved.success, true);
  assert.equal(misplacedAgent.success, false);
  assert.equal(missingAgent.success, false);
});

test("the plan needs distinct names with explicit obligations", () => {
  const missing = CheckPlan.safeParse([{ name: good.name }]);
  const duplicate = CheckPlan.safeParse([
    { name: good.name, isRequired: true },
    { name: good.name, isRequired: false },
  ]);

  assert.equal(missing.success, false);
  assert.equal(duplicate.success, false);
});

test("malformed observations leave separately bound valid results intact", () => {
  const malformed = {
    ...good,
    name: "Malformed",
    runId: 7,
  };
  const malformedBase = { ...good, side: "base", runId: 7 };
  const result = parseObservations([good, malformed, malformedBase]);

  assert.deepEqual(result.entries, [good]);
  assert.deepEqual(result.invalidNames, [malformed.name]);
  assert.deepEqual(result.invalidBaseNames, [good.name]);
  assert.equal(result.hasInvalidEntries, true);
});

test("omitted and undefined verification fields preserve the context and issued invocation", async () => {
  const nativeInvocation = recordNativeInvocation(
    { text: "fixture", sha256: digest, argumentBytes: 8 },
    "fixture",
  );
  const omitted = await readCurrentEvidence(async () => ({
    context,
    nativeInvocation,
  }));
  const undefinedFields = await readCurrentEvidence(async () => ({
    context,
    nativeInvocation,
    checkPlan: undefined,
    checks: undefined,
  }));

  assert.deepEqual(omitted, undefinedFields);
  assert.deepEqual(omitted.context, context);
  assert.equal(omitted.nativeInvocation, nativeInvocation);
  assert.equal(omitted.checkPlan, undefined);
  assert.equal(omitted.checks?.hasInvalidEntries, true);
});

test("an unreadable observation cannot erase valid authority and plan fields", async () => {
  const checkPlan = [{ name: good.name, isRequired: true }];
  const reading = {
    context,
    checkPlan,
    get checks(): never {
      throw new Error("Observation source unavailable.");
    },
  };
  const observed = await readCurrentEvidence(async () => reading);

  assert.deepEqual(observed.context, context);
  assert.deepEqual(observed.checkPlan, checkPlan);
  assert.equal(observed.checks?.hasInvalidEntries, true);
});

test("a circular obligation is invalid and a circular collection is incomplete", () => {
  const plan: unknown[] = [];
  plan.push({ name: good.name, isRequired: plan });
  const evidence: unknown[] = [good];
  evidence.push(evidence);

  assert.equal(CheckPlan.safeParse(plan).success, false);
  const observed = parseObservations(evidence);
  assert.deepEqual(observed.entries, [good]);
  assert.equal(observed.hasInvalidEntries, true);
});

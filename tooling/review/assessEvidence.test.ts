import assert from "node:assert/strict";
import { test } from "node:test";
import {
  assessEvidence,
  type CheckObservation,
  type Observations,
  type ReviewBasis,
} from "./assessEvidence.ts";

const digest = "a".repeat(64);
const required = { name: "Required A", isRequired: true, mustPass: true };
const optional = { name: "Optional B", isRequired: false };
const added = { name: "Added C", isRequired: true };
const plan = [required, optional];
const pass = observation(required.name, "passed");
const basis: ReviewBasis = {
  requirements: ["Exclude muted pins"],
  policySha256: digest,
  packVersion: "fixture",
  packDigest: digest,
  settingsSha256: digest,
};
const blocker = {
  kind: "defect",
  severity: "major",
  condition: "A pinned clip is also muted.",
  evidence:
    "The scripted SQL example selects pins without checking mute status.",
  counterexample: "Unmuted pins are expected to remain visible.",
  location: { path: "feed.sql", revision: digest, line: 1 },
  references: [],
  impact: "Muted pins appear.",
  nextStep: "Exclude muted pins.",
} as const;
const fixture = {
  comparison: "current",
  recordedBasis: basis,
  currentBasis: basis,
  inputSha256: digest,
  recordedPlan: plan,
  currentPlan: plan,
  recordedChecks: observations([pass]),
  currentChecks: observations([pass]),
  findings: [],
  findingBasis: {
    comparison: { base: "fixture base", head: digest },
    files: [
      { path: "feed.sql", after: "select id from clips where is_pinned;" },
    ],
    requirements: basis.requirements,
    sourceSelection: {
      requirements: { source: "Feed contract", revision: "fixture" },
    },
    repositoryContext: [],
    supportingEvidence: { status: "unselected", entries: [], gaps: [] },
  },
  isReviewComplete: true,
} satisfies Parameters<typeof assessEvidence>[0];

test("a complete matching plan clears and an omitted optional check is skipped", () => {
  const result = assessEvidence({
    ...fixture,
    currentPlan: [optional, required],
  });

  assert.equal(result.verdict, "No blocking findings");
  assert.equal(result.checkCoverage, "complete");
  assert.equal(
    result.checks.find(({ name }) => name === optional.name)?.status,
    "skipped",
  );
});

test("plan additions, removals and changed obligations prevent clearance", () => {
  const result = assessEvidence({
    ...fixture,
    currentPlan: [{ ...required, isRequired: false }, added],
  });

  assert.equal(result.verdict, "Inconclusive");
  assert.equal(result.applicability, "current");
  assert.deepEqual(
    result.checks.map(({ name, planChange, wasRequired, isRequired }) => [
      name,
      planChange,
      wasRequired,
      isRequired,
    ]),
    [
      [added.name, "added", undefined, true],
      [optional.name, "removed", false, undefined],
      [required.name, "obligation-changed", true, false],
    ],
  );
});

test("a bound unplanned failure is visible alongside missing checks", () => {
  const result = assessEvidence({
    ...fixture,
    currentChecks: observations([observation(added.name, "failed")]),
  });
  const unplanned = result.checks.find(({ name }) => name === added.name);

  assert.equal(result.verdict, "Inconclusive");
  assert.equal(result.checkCoverage, "incomplete");
  assert.equal(unplanned?.planChange, "unplanned");
  assert.equal(unplanned?.current?.outcome, "failed");
  assert.match(unplanned?.nextStep ?? "", /Reconcile Added C/);
});

test("a blocker remains current while the check plan is unavailable", () => {
  const result = assessEvidence({
    ...fixture,
    currentPlan: undefined,
    findings: [blocker],
  });

  assert.equal(result.verdict, "Changes requested");
  assert.equal(result.applicability, "current");
  assert.equal(result.checkCoverage, "incomplete");
  assert.deepEqual(result.currentFindings, [blocker]);
});

test("a minor fault stays visible without requesting changes", () => {
  const minor = { ...blocker, severity: "minor" } as const;
  const result = assessEvidence({ ...fixture, findings: [minor] });

  assert.equal(result.verdict, "No blocking findings");
  assert.deepEqual(result.currentFindings, [minor]);
});

test("a stale comparison and missing checks keep a finding historical", () => {
  const result = assessEvidence({
    ...fixture,
    comparison: "stale",
    currentChecks: observations([]),
    findings: [blocker],
  });

  assert.equal(result.verdict, "Inconclusive");
  assert.equal(result.applicability, "stale");
  assert.deepEqual(result.historicalFindings, [blocker]);
});

test("duplicate observations prevent clearance and ask the verifier to reconcile", () => {
  const result = assessEvidence({
    ...fixture,
    currentChecks: observations([pass, pass]),
  });
  const row = result.checks.find(({ name }) => name === required.name);

  assert.equal(result.verdict, "Inconclusive");
  assert.equal(row?.status, "duplicate");
  assert.match(row?.nextStep ?? "", /reconcile the duplicate/);
});

test("contradictory observations call for reconciliation and cannot establish a failure", () => {
  const result = assessEvidence({
    ...fixture,
    currentChecks: observations([pass, observation(required.name, "failed")]),
  });
  const row = result.checks.find(({ name }) => name === required.name);

  assert.equal(result.verdict, "Inconclusive");
  assert.equal(row?.status, "conflicting");
  assert.deepEqual(row?.currentProblem?.runIds, [pass.runId]);
  assert.match(row?.nextStep ?? "", /reconcile the conflicting/);
});

test("an invalid optional observation prevents clearance", () => {
  const result = assessEvidence({
    ...fixture,
    currentChecks: {
      entries: [pass],
      invalidNames: [optional.name],
      hasInvalidEntries: true,
      hasUnidentifiedEntries: false,
    },
  });

  assert.equal(result.verdict, "Inconclusive");
  assert.equal(
    result.checks.find(({ name }) => name === optional.name)?.status,
    "invalid",
  );
});

test("contradictions across readings of one run require reconciliation in either direction", () => {
  const failed = { ...pass, outcome: "failed" } as const;
  const forward = assessEvidence({
    ...fixture,
    currentChecks: observations([failed]),
  });
  const inverse = assessEvidence({
    ...fixture,
    recordedChecks: observations([failed]),
  });

  assert.equal(forward.verdict, "Inconclusive");
  assert.equal(inverse.verdict, "Inconclusive");
  const first = forward.checks.find(({ name }) => name === required.name);
  const second = inverse.checks.find(({ name }) => name === required.name);
  assert.equal(first?.status, "conflicting");
  assert.deepEqual(first?.currentProblem, second?.currentProblem);
  assert.deepEqual(first?.recordedProblem, second?.recordedProblem);
  assert.match(first?.nextStep ?? "", /reconcile/);
});

test("a same-run contradiction takes precedence over an identical duplicate", () => {
  const result = assessEvidence({
    ...fixture,
    recordedChecks: observations([pass, pass]),
    currentChecks: observations([{ ...pass, outcome: "failed" }]),
  });

  assert.equal(result.verdict, "Inconclusive");
  const check = result.checks.find(({ name }) => name === required.name);
  assert.equal(check?.status, "conflicting");
  assert.deepEqual(check?.currentProblem?.runIds, [pass.runId]);
});

test("an approved new run failure remains decisive alongside a missing required check", () => {
  const approvedPlan = [...plan, added];
  const result = assessEvidence({
    ...fixture,
    recordedPlan: approvedPlan,
    currentPlan: approvedPlan,
    recordedChecks: observations([pass, observation(added.name, "passed")]),
    currentChecks: observations([
      { ...pass, runId: "new-run", outcome: "failed" },
    ]),
  });

  assert.equal(result.verdict, "Changes requested");
  assert.equal(
    result.checks.find(({ name }) => name === added.name)?.status,
    "missing",
  );
});

function observation(
  name: string,
  outcome: CheckObservation["outcome"],
): CheckObservation {
  return {
    name,
    source: "supplied",
    outcome,
    inputSha256: digest,
    runId: "fixture-run",
    detail: "Scripted result.",
  };
}

function observations(entries: readonly CheckObservation[]): Observations {
  return {
    entries,
    invalidNames: [],
    hasInvalidEntries: false,
    hasUnidentifiedEntries: false,
  };
}

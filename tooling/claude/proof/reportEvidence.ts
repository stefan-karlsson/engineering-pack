import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import type {
  CheckObservation,
  ReviewCheck,
} from "../../review/assessEvidence.ts";
import { createHistory } from "../../selection/testing/history/createHistory.ts";
import { pinnedClipFinding } from "../../selection/testing/pinnedClipFinding.ts";
import { prepareReview } from "../prepareReview.ts";
import { type CurrentReviewContext, ReviewContext } from "../reviewContext.ts";
import { serializeReview } from "../reviewPacket.ts";
import {
  finishReport,
  type Proposal,
  verifyObservedResult,
} from "../reviewReport.ts";
import { toProofSettings } from "../reviewSettings.ts";
import { log } from "./endpoint.ts";
import { toProofContext } from "./proofContext.ts";
import type { ApprovedAssets } from "./verifyAssets.ts";

const tracked = "refs/heads/evidence-head";
const verification = "Verify feed visibility";
const optional = "Run performance checks";
const checks: readonly ReviewCheck[] = [
  { name: verification, isRequired: true, mustPass: true },
  { name: optional, isRequired: false },
];
const suggestion = {
  kind: "suggestion",
  location: "src/feed.sql:1",
  impact: "Naming the sort expression would make the ordering easier to scan.",
  nextStep: "Consider naming the sort expression.",
} as const;

export async function verifyReportEvidence(
  assets: ApprovedAssets,
): Promise<void> {
  assert.equal(process.env.ALLOW_FIXTURE_COMMITS, "yes");
  await using history = await createHistory({ kind: "commit", format: "sha1" });
  delete process.env.ALLOW_FIXTURE_COMMITS;
  await history.point(tracked, "split");
  const context = toProofContext({
    assets,
    requirements: ["Pinned clips may be included only if they are not muted."],
    runtimeVersion: "scripted evidence fixture",
    route: "delegated",
    hasSessionLimit: false,
  });
  const clean = await prepareReview({
    folder: history.folder,
    request: { kind: "range", base: history.ids.first, head: tracked },
    context,
    checks,
  });
  const defective = await prepareReview({
    folder: history.folder,
    request: {
      kind: "range",
      base: history.ids.split,
      head: history.ids.query,
    },
    context,
    checks,
  });
  assert.equal(clean.kind, "prepared");
  assert.equal(defective.kind, "prepared");
  const cleanFixture = makeReviewFixture(clean.input, [suggestion]);
  const blocker = pinnedClipFinding(defective.input.change.comparison.head);
  const defectiveFixture = makeReviewFixture(defective.input, [blocker]);

  await checkCurrentAndIncomplete(cleanFixture, defectiveFixture);
  await checkChangedContext(cleanFixture);
  const addedCheck = { name: "Run ordering checks", isRequired: true };
  const changedPlan = await show(cleanFixture, "changed-check-plan", {
    context: clean.input,
    checks: [cleanFixture.check],
    checkPlan: [...checks, addedCheck],
  });
  assert.equal(changedPlan.kind, "review");
  assert.equal(changedPlan.result.verdict, "Inconclusive");
  assert.equal(changedPlan.evidence.applicability, "current");
  const affected = changedPlan.evidence.checks.find(
    ({ name }) => name === addedCheck.name,
  );
  assert.equal(affected?.planChange, "added");
  assert.equal(affected?.status, "missing");
  const oldBlocker = await show(
    defectiveFixture,
    "historical-blocker-with-missing-required",
    {
      context: { ...defective.input, requirements: ["Include muted clips."] },
      checks: [],
    },
  );
  assert.equal(oldBlocker.kind, "withheld");
  assert.equal(oldBlocker.evidence.verdict, "Inconclusive");
  assert.deepEqual(oldBlocker.evidence.historicalFindings, [blocker]);
  assert.equal(
    oldBlocker.evidence.checks.find(({ name }) => name === verification)
      ?.status,
    "missing",
  );
  await history.point(tracked, "pinned");
  const moved = await show(cleanFixture, "moved-tracked-head");
  assert.equal(moved.kind, "withheld");
  assert.deepEqual(moved.evidence.changedInputs, ["comparison"]);
  assert.equal(
    moved.evidence.checks.find(({ name }) => name === verification)?.status,
    "stale",
  );
  assert.deepEqual(moved.evidence.historicalFindings, [suggestion]);

  const pinned = await show(defectiveFixture, "pinned-after-branch-move");
  assert.equal(pinned.kind, "review");
  assert.equal(pinned.comparisonKind, "pinned");
  assert.equal(pinned.result.verdict, "Changes requested");
}

type Fixture = ReturnType<typeof makeReviewFixture>;

function makeReviewFixture(
  input: Parameters<typeof serializeReview>[0],
  findings: Proposal["findings"],
) {
  const serialized = serializeReview(input);
  assert.equal(serialized.kind, "packet");
  const { packet } = serialized;
  const check: CheckObservation = {
    name: verification,
    inputSha256: packet.sha256,
    runId: "scripted-run-1",
    source: "supplied" as const,
    outcome: "passed",
    detail: "Scripted fixture observation.",
  };
  const proposal = JSON.stringify({
    inputSha256: packet.sha256,
    isReviewComplete: true,
    findings,
    summary: "Scripted assessment of the committed comparison.",
  });
  const observed = verifyObservedResult(proposal, packet, [check]);

  return { input, packet, observed, check };
}

async function checkCurrentAndIncomplete(
  clean: Fixture,
  defective: Fixture,
): Promise<void> {
  const current = await show(clean, "current");
  assert.equal(current.kind, "review");
  assert.equal(current.result.verdict, "No blocking findings");
  assert.deepEqual(current.evidence.currentFindings, [suggestion]);
  assert.equal(
    current.evidence.checks.find(({ name }) => name === verification)?.status,
    "passed",
  );
  assert.equal(
    current.evidence.checks.find(({ name }) => name === optional)?.status,
    "skipped",
  );

  const incomplete = await show(clean, "missing-required", {
    context: clean.input,
    checks: [],
  });
  assert.equal(incomplete.kind, "review");
  assert.equal(incomplete.result.verdict, "Inconclusive");
  assert.equal(
    incomplete.evidence.checks.find(({ name }) => name === verification)
      ?.status,
    "missing",
  );

  const mixed = await show(defective, "blocker-with-missing-required", {
    context: defective.input,
    checks: [clean.check],
  });
  assert.equal(mixed.kind, "review");
  assert.equal(mixed.result.verdict, "Changes requested");
  assert.deepEqual(mixed.evidence.currentFindings, [
    pinnedClipFinding(defective.input.change.comparison.head),
  ]);
  assert.equal(
    mixed.evidence.checks.find(({ name }) => name === verification)?.status,
    "missing",
  );

  const changed = await show(clean, "verification-rerun", {
    context: clean.input,
    checks: [{ ...clean.check, runId: "scripted-run-2" }],
  });
  assert.equal(changed.kind, "review");
  assert.equal(changed.result.verdict, "Inconclusive");
  assert.equal(
    changed.evidence.checks.find(({ name }) => name === verification)?.status,
    "stale",
  );

  const failed = await show(clean, "verification-now-fails", {
    context: clean.input,
    checks: [{ ...clean.check, runId: "scripted-run-2", outcome: "failed" }],
  });
  assert.equal(failed.kind, "review");
  assert.equal(failed.result.verdict, "Changes requested");
  assert.equal(
    failed.evidence.checks.find(({ name }) => name === verification)?.status,
    "stale",
  );
  assert.equal(
    failed.evidence.checks.find(({ name }) => name === verification)?.current
      ?.outcome,
    "failed",
  );
}

async function checkChangedContext(fixture: Fixture): Promise<void> {
  const { input, check } = fixture;
  const changes = {
    policy: { ...input, policySha256: "1".repeat(64) },
    requirements: { ...input, requirements: ["Sort clips by title."] },
    pack: { ...input, packDigest: "2".repeat(64) },
    settings: {
      ...input,
      settings: toProofSettings({
        route: "delegated",
        hasSessionLimit: true,
        allowsParentAgent: true,
      }),
    },
  };
  for (const [part, context] of Object.entries(changes)) {
    const report = await show(fixture, part, { context, checks: [check] });
    assert.equal(report.kind, "withheld");
    assert.deepEqual(report.evidence.changedInputs, [part]);
    assert.deepEqual(report.evidence.currentFindings, []);
    assert.deepEqual(report.evidence.historicalFindings, [suggestion]);
    assert.equal(
      report.evidence.checks.find(({ name }) => name === verification)?.status,
      "stale",
    );
  }
}

async function show(
  fixture: Fixture,
  label: string,
  current: Omit<CurrentReviewContext, "checkPlan"> &
    Pick<Partial<CurrentReviewContext>, "checkPlan"> = {
    context: fixture.input,
    checks: [fixture.check],
  },
) {
  // The trusted fixture state lives outside the repository being reviewed.
  const source = "/work/current-evidence.json";
  await writeFile(
    source,
    JSON.stringify({
      checkPlan: fixture.input.checks,
      ...current,
      context: ReviewContext.parse(current.context),
    }),
    { mode: 0o600 },
  );
  const report = await finishReport({
    ...fixture,
    readCurrent: async () => JSON.parse(await readFile(source, "utf8")),
  });
  assert.ok("evidence" in report && report.evidence);
  log("review-evidence", { case: label, report });

  return { ...report, evidence: report.evidence };
}

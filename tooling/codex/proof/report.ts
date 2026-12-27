import assert from "node:assert/strict";
import { isolationStop, prepareInput } from "../reviewInput.ts";
import { simulateReport } from "../simulateReport.ts";
import { makeFixture } from "./fixture.ts";

export async function exerciseReports() {
  const { history, approval } = await makeFixture();
  await using disposable = history;
  const ref = "refs/heads/proof";
  await disposable.point(ref, "pinned");
  const range = {
    kind: "range",
    base: disposable.ids.split,
    head: disposable.ids.pinned,
  } as const;
  const missing = await prepareInput(disposable.folder, range, undefined);
  assert.equal(missing.kind, "blocked");
  const pinned = await prepareInput(disposable.folder, range, approval);
  assert.equal(pinned.kind, "prepared");
  const tracked = await prepareInput(
    disposable.folder,
    { ...range, head: ref },
    approval,
  );
  assert.equal(tracked.kind, "prepared");

  const common = {
    inputSha256: pinned.inputSha256,
    isReviewComplete: true,
  };
  const failed = {
    name: "muted clips remain hidden",
    runId: "scripted-1",
    inputSha256: pinned.inputSha256,
    outcome: "failed",
    detail: "Scripted loss of the mute filter.",
  };
  const passed = [
    { ...failed, outcome: "passed", detail: "Scripted passing check." },
    {
      ...failed,
      outcome: "passed",
      detail: "Scripted passing check.",
      name: "pinned clips appear",
      runId: "scripted-2",
    },
  ];
  const suggestion = {
    kind: "suggestion",
    location: "src/pinned.sql:1",
    impact: "A named predicate could clarify the filter.",
    nextStep: "Consider extracting the predicate.",
  };
  const blocker = {
    kind: "blocker",
    location: "src/pinned.sql:1",
    impact: "The scripted result includes a muted clip.",
    nextStep: "Apply the mute filter to pinned entries.",
  };

  const failedCheck = await simulateReport({
    input: pinned,
    script: {
      receivedPrompt: pinned.prompt,
      reply: { ...common, findings: [] },
      recordedChecks: [failed],
    },
    readCurrent: async () => ({ approval, checks: [failed] }),
  });
  assert.equal(failedCheck.evidence?.verdict, "Changes requested");
  assert.equal(failedCheck.evidence?.checkCoverage, "incomplete");
  const missingCheck = await simulateReport({
    input: pinned,
    script: {
      receivedPrompt: pinned.prompt,
      reply: { ...common, findings: [suggestion] },
      recordedChecks: [],
    },
    readCurrent: async () => ({ approval, checks: [] }),
  });
  assert.equal(missingCheck.evidence?.verdict, "Inconclusive");
  const suggested = await simulateReport({
    input: pinned,
    script: {
      receivedPrompt: pinned.prompt,
      reply: { ...common, findings: [suggestion] },
      recordedChecks: passed,
    },
    readCurrent: async () => ({ approval, checks: passed }),
  });
  assert.equal(suggested.evidence?.verdict, "No blocking findings");

  const changedCheck = await simulateReport({
    input: pinned,
    script: {
      receivedPrompt: pinned.prompt,
      reply: { ...common, findings: [] },
      recordedChecks: passed,
    },
    readCurrent: async () => ({
      approval: {
        ...approval,
        checks: [...approval.checks, { name: "new gate", isRequired: true }],
      },
      checks: passed,
    }),
  });
  assert.equal(changedCheck.evidence?.verdict, "Inconclusive");
  assert.equal(
    changedCheck.evidence?.checks.find(({ name }) => name === "new gate")
      ?.planChange,
    "added",
  );

  const wrongInput = await simulateReport({
    input: pinned,
    script: {
      receivedPrompt: tracked.prompt,
      reply: { ...common, findings: [] },
      recordedChecks: passed,
    },
    readCurrent: async () => ({ approval, checks: passed }),
  });
  assert.equal(wrongInput.kind, "withheld");
  const missingCurrentApproval = await simulateReport({
    input: pinned,
    script: {
      receivedPrompt: pinned.prompt,
      reply: { ...common, findings: [blocker] },
      recordedChecks: passed,
    },
    readCurrent: async () => ({ approval: undefined, checks: passed }),
  });
  assert.equal(missingCurrentApproval.evidence?.applicability, "unverified");
  assert.equal(missingCurrentApproval.kind, "withheld");
  const changedPolicy = await simulateReport({
    input: pinned,
    script: {
      receivedPrompt: pinned.prompt,
      reply: { ...common, findings: [blocker] },
      recordedChecks: passed,
    },
    readCurrent: async () => ({
      approval: { ...approval, policySha256: "a".repeat(64) },
      checks: passed,
    }),
  });
  assert.deepEqual(changedPolicy.evidence?.changedInputs, ["policy"]);
  assert.equal(changedPolicy.evidence?.currentFindings.length, 0);
  assert.equal(changedPolicy.evidence?.historicalFindings.length, 1);

  await disposable.point(ref, "nextPinned");
  const trackedMoved = await simulateReport({
    input: tracked,
    script: {
      receivedPrompt: tracked.prompt,
      reply: {
        ...common,
        inputSha256: tracked.inputSha256,
        findings: [blocker],
      },
      recordedChecks: [],
    },
    readCurrent: async () => ({ approval, checks: [] }),
  });
  assert.equal(trackedMoved.kind, "withheld");
  assert.deepEqual(trackedMoved.evidence?.changedInputs, ["comparison"]);
  const pinnedAfterMove = await simulateReport({
    input: pinned,
    script: {
      receivedPrompt: pinned.prompt,
      reply: { ...common, findings: [blocker] },
      recordedChecks: [],
    },
    readCurrent: async () => ({ approval, checks: [] }),
  });
  assert.equal(pinnedAfterMove.evidence?.applicability, "current");
  assert.equal(pinnedAfterMove.evidence?.verdict, "Changes requested");
  assert.equal(pinnedAfterMove.mandatoryReview.reason, isolationStop);

  return {
    missing,
    failedCheck,
    missingCheck,
    suggested,
    changedCheck,
    wrongInput,
    missingCurrentApproval,
    changedPolicy,
    trackedMoved,
    pinnedAfterMove,
  };
}

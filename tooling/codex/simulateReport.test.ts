import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { test } from "node:test";
import type { Finding } from "../review/Finding.ts";
import {
  createAnsweringRepository,
  createAnswers,
  createBranch,
  featureRef,
  toCommitId,
} from "../selection/testing/createAnsweringRepository.ts";
import { type PreparedInput, prepareFromRepository } from "./reviewInput.ts";
import { simulateReport } from "./simulateReport.ts";

const base = toCommitId("split");
const pinned = toCommitId("pinned");
const tracked = toCommitId("tracked");
const identity = {
  gitDirectory: "/invented/repo/.git",
  device: "1",
  inode: "2",
};

function approval() {
  return {
    requirements: ["Include pinned clips."],
    sourceSelection: {
      requirements: { source: "Offline fixture", revision: "1" },
      repository: [],
    },
    policySha256: "1".repeat(64),
    packVersion: "0.0.0",
    packDigest: "2".repeat(64),
    runtimeVersion: "fixture",
    checks: [{ name: "test", isRequired: true }],
  };
}

async function prepare(
  head: "pinned" | "tracked",
  identify = async () => identity,
) {
  const branch = createBranch(featureRef, "tracked");
  const answers = createAnswers();
  answers.revisions[base] = [{ kind: "pinned", commitId: base }];
  answers.revisions[tracked] = [{ kind: "pinned", commitId: tracked }];
  answers.revisions[featureRef] = [branch];
  answers.tips[featureRef] = tracked;
  const input = await prepareFromRepository(
    {
      repository: createAnsweringRepository(answers),
      identify,
      readContext: async () => ({
        repositoryContext: [],
        supportingEvidence: { status: "unselected", entries: [], gaps: [] },
      }),
      readFiles: async () => [
        { path: "feed.sql", after: "select id from clips;" },
      ],
    },
    {
      kind: "range",
      base,
      head: head === "pinned" ? pinned : featureRef,
    },
    approval(),
  );
  assert.equal(input.kind, "prepared");
  return { input, answers };
}

function scenario(input: PreparedInput) {
  const recorded = [
    {
      name: "test",
      inputSha256: input.inputSha256,
      runId: "scripted",
      source: "supplied" as const,
      outcome: "passed",
      detail: "Passed.",
    },
  ];
  const current = { approval: approval(), checks: structuredClone(recorded) };
  const findings: Finding[] = [
    {
      kind: "suggestion",
      location: "feed.sql:1",
      impact: "Clarity.",
      nextStep: "Name the predicate.",
    },
  ];
  const script = {
    receivedPrompt: input.prompt,
    reply: {
      inputSha256: input.inputSha256,
      isReviewComplete: true,
      findings,
    },
    recordedChecks: recorded,
  };
  return { input, current, script, readCurrent: async () => current };
}

test("scope, exact prompt bytes, freshness and the verdict come from one preparation", async () => {
  const { input } = await prepare("pinned");
  const packet = input.prompt.split("\n").slice(1).join("\n");
  assert.equal(hash("sha256", packet), input.inputSha256);
  assert.deepEqual(JSON.parse(packet), input.read());
  assert.equal(Object.isFrozen(input), true);
  const report = await simulateReport(scenario(input));
  assert.equal(report.kind, "simulated");
  assert.equal(report.comparison?.head, pinned);
  assert.equal(report.inputSha256, input.inputSha256);
  assert.equal(report.evidence?.verdict, "No blocking findings");
});

test("copies, hybrid scope and hybrid freshness cannot acquire an issued identity", async () => {
  const { input: first } = await prepare("pinned");
  const { input: stale, answers } = await prepare("tracked");
  answers.tips[featureRef] = pinned;
  const genuineStale = await simulateReport(scenario(stale));
  assert.equal(genuineStale.kind, "withheld");
  assert.equal(genuineStale.evidence?.applicability, "stale");
  const variants = [
    { ...scenario(first), input: { ...first } },
    { ...scenario(first), input: { ...first, read: stale.read } },
    { ...scenario(stale), input: { ...stale, finish: first.finish } },
  ];
  for (const variant of variants) {
    const report = await simulateReport({
      ...variant,
      readCurrent: async () =>
        assert.fail("Unissued input requested current evidence."),
    });
    assert.equal(report.kind, "withheld");
    assert.equal(report.evidence, undefined);
    assert.equal("comparison" in report, false);
  }
  const mismatch = await simulateReport({ ...scenario(first), input: stale });
  assert.equal(mismatch.kind, "withheld");
  assert.equal(mismatch.evidence, undefined);
});

test("caller edits during freshness or after return cannot rewrite the bound evidence", async () => {
  const started = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<typeof identity>();
  let identityReads = 0;
  const { input } = await prepare("pinned", async () => {
    identityReads++;
    if (identityReads <= 2) {
      return identity;
    }
    started.resolve();
    return finish.promise;
  });
  const trial = scenario(input);
  const pending = simulateReport(trial);
  await started.promise;

  trial.script.reply.findings[0] = {
    kind: "defect",
    severity: "major",
    condition: "A pinned clip is muted.",
    evidence: "Replaced.",
    counterexample: "Replaced.",
    location: { path: "feed.sql", revision: pinned, line: 1 },
    references: [],
    impact: "Replaced.",
    nextStep: "Replaced.",
  };
  trial.script.receivedPrompt = (await prepare("tracked")).input.prompt;
  trial.script.recordedChecks[0] = {
    ...trial.script.recordedChecks[0],
    name: "edited",
    source: "supplied",
    inputSha256: input.inputSha256,
    runId: "scripted",
    outcome: "failed",
    detail: "Edited.",
  };
  trial.current.approval.requirements.push("Edited during freshness.");
  trial.current.checks.length = 0;
  Object.assign(input.read().comparison, { head: tracked });
  finish.resolve(identity);

  const report = await pending;
  assert.equal(report.kind, "simulated");
  assert.equal(report.comparison?.head, pinned);
  assert.equal(report.evidence?.verdict, "No blocking findings");
  assert.equal(report.evidence.currentFindings.at(0)?.kind, "suggestion");
  assert.equal(report.evidence.checks.at(0)?.current?.detail, "Passed.");
  const baseline = structuredClone(report);
  trial.current.approval.requirements.length = 0;
  trial.script.reply.findings.length = 0;
  assert.deepEqual(report, baseline);
  assert.deepEqual(input.read().requirements, ["Include pinned clips."]);
});

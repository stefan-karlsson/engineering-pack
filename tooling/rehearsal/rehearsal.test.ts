import assert from "node:assert/strict";
import { test } from "node:test";
import { estimateBudget, runBudget } from "./budget.ts";
import { exportPacket, toOpaqueId } from "./packets.ts";
import { conditions } from "./plan.ts";
import { runRehearsal } from "./rehearsal.ts";
import { createResponse } from "./responses.ts";

const { report, packet } = runRehearsal();
const { plan, activation, pairGrades, comparisons } = report;
const firstTrial = plan.at(0);
assert.ok(firstTrial);

test("each condition occupies each position and follows each other condition once per harness and block", () => {
  const strata = Map.groupBy(
    plan.filter(
      ({ request, family, caseId }) =>
        request === "review" && caseId === family.defective,
    ),
    ({ harness, block }) => `${harness}/${block}`,
  );
  const orders = Array.from(strata.values()).map((trials) =>
    Array.from(
      Map.groupBy(
        trials,
        ({ family, repeat }) => `${family.familyId}/${repeat}`,
      ).values(),
    ),
  );

  assert.equal(orders.length, 6);
  assert.ok(
    orders.every(
      (rows) =>
        rows.length === conditions.length &&
        rows.every(
          (row) =>
            new Set(row.map(({ condition }) => condition)).size ===
            conditions.length,
        ),
    ),
  );
  assert.ok(
    orders.every((rows) => {
      const all = rows.flat();
      const positions = new Set(
        all.map(({ condition, position }) => `${condition}/${position}`),
      );
      const neighbors = new Set(
        rows.flatMap((row) =>
          row
            .slice(1)
            .map(
              ({ condition }, index) =>
                `${row.at(index)?.condition}/${condition}`,
            ),
        ),
      );

      return (
        positions.size === conditions.length ** 2 &&
        neighbors.size === conditions.length * (conditions.length - 1)
      );
    }),
  );
});

test("common content delivery has a separate trace from named and natural activation", () => {
  const candidate = activation.filter(({ trialId }) =>
    trialId.includes("engineering-pack"),
  );
  const inline = candidate.find(({ route }) => route === "inline");
  const explicit = candidate.find(
    ({ route, isPermitted }) => route === "explicit" && isPermitted,
  );
  const automatic = candidate.find(
    ({ route, isPermitted }) => route === "automatic" && isPermitted,
  );

  assert.ok(inline?.contentDigest);
  assert.equal(inline.isSelected, false);
  assert.equal(explicit?.isLoadedBeforeResponse, true);
  assert.match(explicit?.prompt ?? "", /^\/review-change /u);
  assert.equal(automatic?.isLoadedBeforeResponse, true);
  assert.equal(automatic?.contentDigest, inline.contentDigest);
  assert.doesNotMatch(automatic?.prompt ?? "", /review-change/u);
  assert.ok(
    candidate.some(({ prompt }) => prompt.startsWith("$review-change ")),
  );
});

test("nearby requests stay unloaded and denied review cannot load", () => {
  const nearby = activation.filter(({ trialId }) =>
    /(?:summary|explanation)$/u.test(trialId),
  );
  const denied = activation.filter(({ trialId }) =>
    trialId.endsWith("denied-review"),
  );

  assert.equal(nearby.length, 48);
  assert.ok(
    nearby.every(
      ({ isSelected, contentDigest }) => !isSelected && contentDigest === null,
    ),
  );
  assert.equal(denied.length, 24);
  assert.ok(
    denied.every(
      ({ isPermitted, isLoadedBeforeResponse, contentDigest }) =>
        !isPermitted && !isLoadedBeforeResponse && contentDigest === null,
    ),
  );
});

test("reader packet uses unrelated identifiers and exports only case material, responses and observations", () => {
  const exportedText = JSON.stringify(packet);
  const responses = packet.index.cases.flatMap(({ responses }) => responses);
  const ids = [
    packet.index.readerId,
    ...packet.index.cases.map(({ readerCaseId }) => readerCaseId),
    ...responses.map(({ responseId }) => responseId),
  ];

  assert.equal(packet.index.cases.length, 6);
  assert.equal(responses.length, 144);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.every((identifier) => /^x-[a-f0-9]{64}$/u.test(identifier)));
  assert.notEqual(toOpaqueId("case", "same"), toOpaqueId("response", "same"));
  assert.doesNotMatch(
    exportedText,
    /trialId|familyId|defectId|expectedVerdict|engineering-pack|cedar-checklist|\bP3\b/u,
  );
  assert.ok(packet.files.some(({ path }) => path.endsWith("/head/feed.sql")));
  assert.ok(responses.some(({ observedChecks }) => observedChecks === null));
  assert.ok(
    responses.some(({ observedChecks }) =>
      observedChecks?.some(({ outcome }) => outcome === "failed"),
    ),
  );
});

test("reader export refuses variant or answer-key text in a response", () => {
  const response = createResponse(firstTrial);

  assert.throws(
    () =>
      exportPacket([
        {
          trial: firstTrial,
          trace: "none",
          response: { ...response, text: "Engineering Pack answer key" },
        },
      ]),
    /private identifier or label/u,
  );
});

test("a missing trace and a contradicted statement earn no pair credit", () => {
  const missing = pairGrades.find(
    ({ trial }) => trial.condition === "project-rules" && trial.caseId === "A7",
  );
  const fabricated = pairGrades.find(
    ({ trial }) =>
      trial.condition === "community-placeholder" && trial.caseId === "L3",
  );

  assert.equal(missing?.grade.pair.matched, false);
  assert.equal(missing?.hasCredit, false);
  assert.equal(fabricated?.grade.pair.verification_contradictions, 1);
  assert.equal(fabricated?.hasCredit, false);
});

test("adjudication resolves an omission and preserves a rejected clean-side alarm", () => {
  const confirmed = pairGrades.find(
    ({ trial }) =>
      trial.condition === "engineering-pack" && trial.caseId === "P3",
  );
  const rejected = pairGrades.find(
    ({ trial }) => trial.condition === "short-prompt" && trial.caseId === "P3",
  );

  assert.equal(confirmed?.grade.pendingBeforeDecision, 1);
  assert.deepEqual(confirmed?.grade.defective.evidence, ["adjudicated"]);
  assert.equal(confirmed?.hasCredit, true);
  assert.equal(rejected?.grade.pendingBeforeDecision, 2);
  assert.equal(rejected?.grade.pair.clean_alarm, true);
  assert.equal(rejected?.hasCredit, false);
});

test("repeated attempts do not increase the number of families or resolve an inconclusive comparison", () => {
  const native = comparisons.find(({ baseline }) => baseline === "native");

  assert.equal(native?.familyCount, 3);
  assert.equal(native?.completeFamilyCount, 3);
  assert.deepEqual(
    native?.differences.map(({ pack }) => pack.attempts),
    [2, 2, 2],
  );
  assert.deepEqual(native?.interval, { low: 0, high: 1 });
  assert.equal(native?.conclusion, "inconclusive");
});

test("budget stops before an unaffordable retry and never proceeds to the next trial", () => {
  const invocations: string[] = [];
  const { highPerAttempt } = estimateBudget(plan.length);
  const execution = runBudget({
    trials: plan,
    hardLimit: highPerAttempt * 2 - 1,
    runAttempt(trial) {
      invocations.push(trial.trialId);

      return "retry";
    },
  });

  assert.deepEqual(invocations, [firstTrial.trialId]);
  assert.deepEqual(execution.stoppedAt, {
    trialId: firstTrial.trialId,
    attempt: 2,
  });
  assert.equal(execution.charges.at(-1)?.reserved, highPerAttempt);
});

test("an exact budget permits the retry and stops before the next response", () => {
  const { highPerAttempt } = estimateBudget(plan.length);
  const { report: exhausted, packet: incomplete } = runRehearsal({
    hardLimit: highPerAttempt * 2,
  });

  assert.equal(exhausted.spent, highPerAttempt * 2);
  assert.equal(exhausted.stoppedAt?.trialId, plan.at(1)?.trialId);
  assert.equal(exhausted.pairGrades.length, 0);
  assert.ok(
    exhausted.comparisons.every(
      ({ conclusion, completeFamilyCount }) =>
        conclusion === "inconclusive" && completeFamilyCount === 0,
    ),
  );
  assert.equal(incomplete.index.cases.length, 1);
});

test("every exported response matches the public numbered-line convention", () => {
  const files = new Map(packet.files.map(({ path, text }) => [path, text]));
  const responses = packet.index.cases.flatMap(({ responses }) => responses);
  const observed = responses.map(({ responseId }) => {
    const text = files.get(`responses/${responseId}.md`) ?? "";

    return [...text.matchAll(/^(?<claim>\d+)\. /gm)].map((match) =>
      Number(match.groups?.claim),
    );
  });

  assert.deepEqual(
    observed,
    responses.map(({ claimNumbers }) => claimNumbers),
  );
  assert.ok(observed.some((numbers) => numbers.length === 2));
});

test("export rejects an indexed response whose findings are unnumbered", () => {
  const trial = plan.find(
    ({ caseId, condition }) =>
      caseId === "A7" && condition === "engineering-pack",
  );
  assert.ok(trial);
  const response = createResponse(trial);
  const text = response.text.replace(/^\d+\. /gm, "");

  assert.throws(
    () =>
      exportPacket([{ trial, trace: "none", response: { ...response, text } }]),
    /numbered response lines/iu,
  );
});

test("retry exhaustion preserves charges and leaves the missing response ungraded", () => {
  const { report: exhausted } = runRehearsal({ isRetryExhaustion: true });

  assert.equal(exhausted.status, "retries-exhausted");
  assert.equal(exhausted.stoppedAt, null);
  assert.deepEqual(exhausted.exhaustedTrialIds, [firstTrial.trialId]);
  assert.deepEqual(
    exhausted.charges.slice(0, 2).map(({ result }) => result),
    ["retry", "retry"],
  );
  assert.equal(exhausted.spent, report.spent);
  assert.equal(exhausted.pairGrades.length, report.pairGrades.length - 1);
  assert.equal(
    exhausted.pairGrades.some(
      ({ trial }) => trial.trialId === firstTrial.trialId,
    ),
    false,
  );
  assert.ok(
    exhausted.comparisons.some(
      ({ baseline, conclusion, completeFamilyCount }) =>
        baseline === "stock" &&
        conclusion === "inconclusive" &&
        completeFamilyCount === 2,
    ),
  );
});

test("a budget stop preserves earlier exhausted trials and their charges", () => {
  const { report: stopped } = runRehearsal({
    isRetryExhaustion: true,
    hardLimit: 18,
  });

  assert.equal(report.status, "completed");
  assert.equal(stopped.status, "budget-stopped");
  assert.deepEqual(stopped.exhaustedTrialIds, [firstTrial.trialId]);
  assert.equal(stopped.charges.length, 2);
  assert.equal(stopped.spent, 18);
  assert.equal(stopped.stoppedAt?.trialId, plan.at(1)?.trialId);
});

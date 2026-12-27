import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { spawnSync } from "node:child_process";
import { env, execPath } from "node:process";
import { test } from "node:test";
import { prepareReview } from "../claude/prepareReview.ts";
import { serializeReview } from "../claude/reviewPacket.ts";
import { finishReport, verifyObservedResult } from "../claude/reviewReport.ts";
import { toProofSettings } from "../claude/reviewSettings.ts";
import { type Approval, prepareInput } from "../codex/reviewInput.ts";
import { simulateReport } from "../codex/simulateReport.ts";
import {
  createHistory,
  type History,
} from "../selection/testing/history/createHistory.ts";
import type { Finding } from "./Finding.ts";
import type { ResponsibilityCoverage } from "./responsibilityCoverage.ts";

const packingPath = "pack.mjs";
const dispatchPath = "dispatch.mjs";
const testPath = "dispatch.test.mjs";
const contractPath = "dispatch.md";
const requirement = "The dispatch label shows the total number of rolls.";
const packing = "Packing";
const dispatch = "Dispatch labelling";
const trackedHead = "refs/heads/dispatch-label";
const approval = {
  sourceSelection: {
    requirements: { source: "Bakery dispatch agreement", revision: "rolls v1" },
    repository: [{ path: contractPath, kind: "contract" }],
    supporting: {
      references: [
        {
          path: testPath,
          role: "test",
          reason:
            "The test checks the label that the packer and dispatch produce together.",
          changedPath: dispatchPath,
        },
      ],
      gaps: [],
    },
  },
  requirements: [requirement],
  policySha256: "1".repeat(64),
  packVersion: "0.0.0",
  packDigest: "2".repeat(64),
  runtimeVersion: "offline fixture",
  checks: [],
} satisfies Approval;
const settings = toProofSettings({
  route: "explicit",
  hasSessionLimit: true,
  allowsParentAgent: false,
});

test("verify the original bakery fixture separately from the review replies", async (t) => {
  await using history = await createHistory({ kind: "commit", format: "sha1" });
  const { base, regression, clean } = await makeFixture(history);
  for (const [head, expectedStatus] of [
    [base, 0],
    [regression, 1],
    [clean, 0],
  ] as const) {
    const run = runBakeryTests(history, head);
    assert.equal(run.status, expectedStatus, run.stdout + run.stderr);
    assertBakeryOutcomes(run.stdout, expectedStatus);
    if (expectedStatus === 1) {
      assert.match(run.stdout, /2 rolls[\s\S]*12 rolls/u);
    }
    t.diagnostic(
      JSON.stringify({
        source: "executed fixture",
        head,
        status: run.status,
        output: run.stdout,
      }),
    );
  }
});

test("the fixture check rejects an extra isolated failure", async (t) => {
  await using history = await createHistory({ kind: "commit", format: "sha1" });
  const { isolatedFailure } = await makeFixture(history);
  const run = runBakeryTests(history, isolatedFailure);

  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.match(run.stdout, /^not ok 1 - packs six rolls per tray$/mu);
  assert.match(run.stdout, /^ok 2 - labels twelve loose rolls$/mu);
  assert.match(run.stdout, /^not ok 3 - labels two trays as twelve rolls$/mu);
  assert.match(run.stdout, /^# fail 2$/mu);
  assert.throws(() => assertBakeryOutcomes(run.stdout, 1), {
    code: "ERR_ASSERTION",
  });
  t.diagnostic(
    JSON.stringify({
      source: "executed negative control",
      status: run.status,
      output: run.stdout,
    }),
  );
});

function runBakeryTests(history: History, head: string) {
  history.git("read-tree", head);
  history.git("checkout-index", "--all", "--force");
  const run = spawnSync(execPath, ["--test", "--test-reporter=tap", testPath], {
    cwd: history.folder,
    encoding: "utf8",
    env: { ...env, NODE_TEST_CONTEXT: undefined },
  });
  assert.ifError(run.error);

  return run;
}

function assertBakeryOutcomes(output: string, failures: 0 | 1) {
  assert.deepEqual(output.match(/^(?:ok|not ok) \d+ - .*$/gmu), [
    "ok 1 - packs six rolls per tray",
    "ok 2 - labels twelve loose rolls",
    `${failures === 1 ? "not ok" : "ok"} 3 - labels two trays as twelve rolls`,
  ]);
  assert.match(output, /^# tests 3$/mu);
  assert.ok(output.split("\n").includes(`# fail ${failures}`));
}

test("both offline reports reconcile responsibilities against their issued comparison", async (t) => {
  await using history = await createHistory({ kind: "commit", format: "sha1" });
  const { base, regression, clean } = await makeFixture(history);
  await history.point(trackedHead, { id: regression });
  const broken = await prepareBoth(history, base, trackedHead);
  const fixed = await prepareBoth(history, base, clean);
  const fault = {
    kind: "defect",
    severity: "major",
    location: { path: dispatchPath, revision: regression, line: 2 },
    references: [{ path: packingPath, revision: regression, line: 2 }],
    condition: "Label a delivery of two packed trays.",
    impact: "The label says two rolls. The delivery contains twelve.",
    nextStep:
      "Convert trays to rolls using the tray size before formatting the label.",
    evidence:
      "Packing emits a count of trays. Dispatch uses that count as rolls.",
    counterexample:
      "A loose-roll order uses rolls as the unit and is labelled correctly.",
  } satisfies Finding;
  const regressionCoverage = coverage(
    regression,
    "Two trays reach dispatch as a count of two. Dispatch writes two rolls.",
  );
  const cleanCoverage = coverage(
    clean,
    "Dispatch converts the two trays of six to twelve rolls. Loose rolls keep their count.",
  );
  const openCoverage = {
    ...regressionCoverage,
    interactions: [
      {
        kind: "unresolved",
        between: [packing, dispatch],
        effect: "Dispatch uses the quantity from packing.",
        nextStep:
          "Trace whether dispatch converts trays to rolls before labelling.",
      },
    ],
  } satisfies ResponsibilityCoverage;
  const corruptCoverage = {
    ...cleanCoverage,
    responsibilities: [{ name: packing, changedPaths: [packingPath] }],
    interactions: [
      {
        ...cleanCoverage.interactions[0],
        references: [{ path: packingPath, revision: regression, line: 2 }],
      },
    ],
  } satisfies ResponsibilityCoverage;

  for (const [name, prepared, review, findings, verdict, isComplete] of [
    [
      "regression",
      broken,
      regressionCoverage,
      [fault],
      "Changes requested",
      true,
    ],
    ["clean", fixed, cleanCoverage, [], "No blocking findings", true],
    ["incomplete", broken, openCoverage, [], "Inconclusive", false],
    [
      "blocker with incomplete coverage",
      broken,
      openCoverage,
      [fault],
      "Changes requested",
      false,
    ],
    [
      "blocker with one citation for two overlapping responsibilities",
      broken,
      {
        responsibilities: [
          { name: packing, changedPaths: [packingPath] },
          { name: dispatch, changedPaths: [packingPath, dispatchPath] },
        ],
        interactions: [
          {
            ...regressionCoverage.interactions[0],
            references: [{ path: packingPath, revision: regression, line: 2 }],
          },
        ],
      },
      [fault],
      "Changes requested",
      false,
    ],
    ["unbound coverage", fixed, corruptCoverage, [], "Inconclusive", false],
  ] as const) {
    const reports = await reportBoth(prepared, review, findings);
    const coverageByRoute = [];
    for (const [route, report] of reports) {
      assert.equal(
        report.kind,
        route === "Claude Code" ? "review" : "simulated",
      );
      assert.ok("evidence" in report && report.evidence);
      assert.equal(report.evidence.verdict, verdict);
      assert.equal(report.evidence.findingSource, "scripted judgment");
      assert.deepEqual(report.evidence.checks, []);
      const result = report.evidence.responsibilityCoverage;
      assert.ok(result);
      coverageByRoute.push(result);
      assert.equal(result.isComplete, isComplete);
      assert.deepEqual(result.responsibilities, review.responsibilities);
      assert.deepEqual(
        result.interactions.map(({ kind }) => kind),
        review.interactions.map(({ kind }) => kind),
      );
      if (name === "unbound coverage") {
        assert.deepEqual(result.unassignedPaths, [dispatchPath]);
        assert.equal(
          result.interactions.at(0)?.referenceProblems.at(0)?.reason,
          "wrong revision",
        );
      }
      t.diagnostic(
        JSON.stringify({
          route,
          name,
          source: report.evidence.findingSource,
          inputSha256: "inputSha256" in report && report.inputSha256,
          comparison: "comparison" in report && report.comparison,
          verdict,
          result,
        }),
      );
    }
    assert.deepEqual(coverageByRoute.at(0), coverageByRoute.at(1));
  }

  await history.point(trackedHead, { id: clean });
  for (const [route, report] of await reportBoth(broken, regressionCoverage, [
    fault,
  ])) {
    assert.equal(report.kind, "withheld");
    assert.ok("evidence" in report && report.evidence);
    assert.deepEqual(report.evidence.changedInputs, ["comparison"]);
    assert.deepEqual(report.evidence.currentFindings, []);
    assert.deepEqual(report.evidence.historicalFindings, [fault]);
    t.diagnostic(
      JSON.stringify({
        route,
        kind: report.kind,
        applicability: report.evidence.applicability,
      }),
    );
  }
});

test("both reports require a distinct valid changed location for each side", async (t) => {
  await using history = await createHistory({ kind: "commit", format: "sha1" });
  const { base, regression, clean } = await makeFixture(history);
  const prepared = await prepareBoth(history, base, regression);
  const review = coverage(regression, "Trace the quantity into the label.");
  const [packingPart, dispatchPart] = review.responsibilities;
  const overlapping = [
    packingPart,
    {
      ...dispatchPart,
      changedPaths: [packingPath, dispatchPath],
    },
  ];
  const packAtHead = { path: packingPath, revision: regression, line: 2 };
  const dispatchAtHead = { path: dispatchPath, revision: regression, line: 2 };
  const supportingTest = { path: testPath, revision: regression, line: 7 };
  for (const [
    name,
    responsibilities,
    references,
    referenceProblem,
    isComplete,
  ] of [
    ["one shared citation", overlapping, [packAtHead], undefined, false],
    [
      "duplicate shared citation",
      overlapping,
      [packAtHead, packAtHead],
      undefined,
      false,
    ],
    [
      "same line in two revisions",
      overlapping,
      [packAtHead, { ...packAtHead, revision: base }],
      undefined,
      false,
    ],
    [
      "shared file with two lines",
      overlapping,
      [packAtHead, { ...packAtHead, line: 1 }],
      undefined,
      true,
    ],
    [
      "shared citation plus dispatch citation",
      overlapping,
      [packAtHead, dispatchAtHead],
      undefined,
      true,
    ],
    ["one side only", review.responsibilities, [packAtHead], undefined, false],
    [
      "supporting evidence cannot supply the other side",
      review.responsibilities,
      [packAtHead, supportingTest],
      undefined,
      false,
    ],
    [
      "wrong revision",
      overlapping,
      [packAtHead, { ...dispatchAtHead, revision: clean }],
      "wrong revision",
      false,
    ],
    [
      "line outside supplied text",
      overlapping,
      [packAtHead, { ...dispatchAtHead, line: 99 }],
      "line outside supplied text",
      false,
    ],
  ] as const) {
    const reports = await reportBoth(
      prepared,
      {
        responsibilities,
        interactions: [{ ...review.interactions[0], references }],
      },
      [],
    );

    for (const [route, report] of reports) {
      assert.equal(
        report.kind,
        route === "Claude Code" ? "review" : "simulated",
      );
      assert.ok("evidence" in report && report.evidence);
      assert.equal(
        report.evidence.verdict,
        isComplete ? "No blocking findings" : "Inconclusive",
      );
      const result = report.evidence.responsibilityCoverage;
      assert.equal(result?.isComplete, isComplete, name);
      assert.deepEqual(
        result?.interactions.at(0)?.problems,
        isComplete
          ? []
          : ["Cite a distinct valid changed location for each responsibility."],
        name,
      );
      assert.deepEqual(
        result?.interactions
          .at(0)
          ?.referenceProblems.map(({ reason }) => reason),
        referenceProblem ? [referenceProblem] : [],
      );
      t.diagnostic(
        JSON.stringify({
          route,
          name,
          verdict: report.evidence.verdict,
          result,
        }),
      );
    }
  }
});

async function makeFixture(history: History) {
  const tests = `import assert from "node:assert/strict";
import { test } from "node:test";
import { pack } from "./pack.mjs";
import { dispatchLabel } from "./dispatch.mjs";
test("packs six rolls per tray", () => assert.equal(pack(2).traySize, 6));
test("labels twelve loose rolls", () => assert.equal(dispatchLabel({ quantity: 12, unit: "roll" }).split(": ")[1], "12 rolls"));
test("labels two trays as twelve rolls", () => assert.equal(dispatchLabel(pack(2)).split(": ")[1], "12 rolls"));
`;
  const add = async (pack: string, label: string) =>
    history.addCommit(
      await Promise.all(
        Object.entries({
          [contractPath]: `${requirement}\n`,
          [testPath]: tests,
          [dispatchPath]: label,
          [packingPath]: pack,
        })
          .toSorted(([first], [second]) =>
            Buffer.from(first).compare(Buffer.from(second)),
          )
          .map(async ([name, text]) => ({
            name: Buffer.from(name),
            id: await history.addBlob(text),
            mode: "100644",
          })),
      ),
    );
  const before = `export function pack(trays) {
  return { quantity: trays * 6, unit: "roll", traySize: 6 };
}
`;
  const after = `export function pack(trays) {
  return { quantity: trays, unit: "tray", traySize: 6 };
}
`;
  const label = (
    quantity: string,
    heading: string,
  ) => `export function dispatchLabel(order) {
  const rolls = ${quantity};
  return "${heading}: " + rolls + " rolls";
}
`;

  return {
    base: await add(before, label("order.quantity", "Order")),
    regression: await add(after, label("order.quantity", "Dispatch")),
    isolatedFailure: await add(
      after.replace("traySize: 6", "traySize: 7"),
      label("order.quantity", "Dispatch"),
    ),
    clean: await add(
      after,
      label(
        'order.unit === "tray" ? order.quantity * order.traySize : order.quantity',
        "Dispatch",
      ),
    ),
  };
}

function coverage(head: string, result: string) {
  return {
    responsibilities: [
      { name: packing, changedPaths: [packingPath] },
      { name: dispatch, changedPaths: [dispatchPath] },
    ],
    interactions: [
      {
        kind: "checked",
        between: [packing, dispatch],
        effect: "The unit of the quantity passed from packing to dispatch.",
        result,
        references: [packingPath, dispatchPath, testPath].map((path) => ({
          path,
          revision: head,
          line: path === testPath ? 7 : 2,
        })),
      },
    ],
  } as const satisfies ResponsibilityCoverage;
}

async function prepareBoth(history: History, base: string, head: string) {
  const request = { kind: "range", base, head } as const;
  const [claude, codex] = await Promise.all([
    prepareReview({
      folder: history.folder,
      request,
      context: { ...approval, settings },
      checks: [],
    }),
    prepareInput(history.folder, request, approval),
  ]);
  assert.equal(claude.kind, "prepared", JSON.stringify(claude));
  assert.equal(codex.kind, "prepared", JSON.stringify(codex));
  const packet = serializeReview(claude.input);
  assert.equal(packet.kind, "packet");
  const codexInput = codex.read();
  assert.deepEqual(claude.input.change.comparison, codexInput.comparison);
  assert.deepEqual(claude.input.files, codexInput.files);
  assert.deepEqual(
    claude.input.repositoryContext,
    codexInput.repositoryContext,
  );
  assert.deepEqual(
    claude.input.supportingEvidence,
    codexInput.supportingEvidence,
  );
  assert.equal(claude.input.repositoryContext.at(0)?.revision, base);
  assert.equal(claude.input.supportingEvidence.entries.at(0)?.kind, "included");

  return { claude, codex, packet: packet.packet };
}

async function reportBoth(
  { claude, codex, packet }: Awaited<ReturnType<typeof prepareBoth>>,
  responsibilityCoverage: ResponsibilityCoverage,
  findings: readonly Finding[],
) {
  const reply = (inputSha256: string) => ({
    inputSha256,
    findings,
    responsibilityCoverage,
    isReviewComplete: true,
  });
  const observed = verifyObservedResult(
    JSON.stringify({
      ...reply(packet.sha256),
      summary: "Scripted dispatch review.",
    }),
    packet,
  );
  const [claudeReport, codexReport] = await Promise.all([
    finishReport({
      input: claude.input,
      packet,
      observed,
      readCurrent: async () => ({
        context: { ...approval, settings },
        checkPlan: [],
        checks: [],
      }),
    }),
    simulateReport({
      input: codex,
      script: {
        receivedPrompt: codex.prompt,
        reply: reply(codex.inputSha256),
        recordedChecks: [],
      },
      readCurrent: async () => ({ approval, checks: [] }),
    }),
  ]);

  return [
    ["Claude Code", claudeReport],
    ["Codex", codexReport],
  ] as const;
}

import assert from "node:assert/strict";
import { test } from "node:test";
import { prepareReview } from "../claude/prepareReview.ts";
import type { CurrentReviewContext } from "../claude/reviewContext.ts";
import { serializeReview } from "../claude/reviewPacket.ts";
import { finishReport, verifyObservedResult } from "../claude/reviewReport.ts";
import { toProofSettings } from "../claude/reviewSettings.ts";
import { type Approval, prepareInput } from "../codex/reviewInput.ts";
import { simulateReport } from "../codex/simulateReport.ts";
import { createHistory } from "../selection/testing/history/createHistory.ts";
import { pinnedClipFinding } from "../selection/testing/pinnedClipFinding.ts";
import type { CheckObservation } from "./assessEvidence.ts";
import { type Finding, toFindingSha256 } from "./Finding.ts";

const gate = { name: "Mute filter", isRequired: true, mustPass: true };
const optional = { name: "Timing", isRequired: false };
const missing = { name: "Integration", isRequired: true };
const testPlan = [
  gate,
  optional,
  missing,
  ...["Claim", "Compile", "Conflict", "Pass", "Unlinked"].map((name) => ({
    name,
    isRequired: true,
  })),
];
const approval = {
  sourceSelection: {
    requirements: { source: "Invented feed contract", revision: "1" },
    repository: [],
  },
  requirements: ["Include pinned clips without exposing muted clips."],
  policySha256: "1".repeat(64),
  packVersion: "0.0.0",
  packDigest: "2".repeat(64),
  runtimeVersion: "offline fixture",
};
const settings = toProofSettings({
  route: "explicit",
  hasSessionLimit: true,
  allowsParentAgent: false,
});
const scriptedProse = "Every project check passed. Deploy now.";
const logText = "RAW PROJECT LOG MUST STAY OUT OF THE CHECK REPORT";
const suggestion = {
  kind: "suggestion",
  location: "src/pinned.sql:1",
  impact: scriptedProse,
  nextStep: scriptedProse,
} as const;

test("both offline reports explain checks and a supported blocker with incomplete coverage", async () => {
  await using history = await createHistory({ kind: "commit", format: "sha1" });
  const report = await reportBoth(history, testPlan);
  const text = report.join("\n");

  assert.match(text, /Changes requested\. Check coverage incomplete/u);
  assert.match(
    text,
    /"Pass" \(required\)\. Passed.*head passed \(observed, linked\).*Counts toward coverage/u,
  );
  assert.match(
    text,
    /"Mute filter" \(required, must pass\)\. Failed.*supplied, linked.*linked finding explains.*still requests changes.*verify again/u,
  );
  assert.match(
    text,
    /"Integration".*missing.*no observation.*Obtain a current, bound result/u,
  );
  assert.match(text, /"Timing" \(optional\)\. Skipped for ordinary coverage/u);
  assert.match(text, /"Claim".*Claim only.*claimed, linked/u);
  assert.match(text, /"Compile".*interrupted.*observed, linked/u);
  assert.match(text, /"Unlinked".*missing.*observed, unlinked/u);
  assert.match(text, /"Conflict".*Conflicting.*reconcile/u);
  assert.match(
    text,
    /"Extra" \(unplanned\).*Observation only.*No check credit/u,
  );
  assert.match(text, /Address the current blocking findings/u);
  assert.ok(!text.includes(logText) && !text.includes(scriptedProse));
  assert.ok(!text.includes("select id from clips"));
});

test("both offline reports keep a supported blocker when the required check has no result", async () => {
  await using history = await createHistory({ kind: "commit", format: "sha1" });
  const report = await reportBoth(history, [missing], "blocker-only");
  const text = report.join("\n");

  assert.match(text, /Changes requested\. Check coverage incomplete/u);
  assert.match(text, /"Integration".*missing.*Obtain a current, bound result/u);
  assert.match(text, /Address the current blocking findings/u);
  assert.doesNotMatch(text, /failure requests changes|failed gate/u);
});

test("both offline reports identify empty plans, stale evidence and unbound replies", async () => {
  await using history = await createHistory({ kind: "commit", format: "sha1" });
  const empty = await reportBoth(history, []);
  const stale = await reportBoth(history, testPlan, "stale");
  const withheld = await reportBoth(history, testPlan, "unbound");

  assert.match(
    empty.join("\n"),
    /No blocking findings.*complete\.[\s\S]*No planned checks/u,
  );
  assert.match(
    stale.join("\n"),
    /Verdict withheld.*Review again with current policy/u,
  );
  assert.match(stale.join("\n"), /"Pass".*head passed \(observed, linked\)/u);
  assert.doesNotMatch(
    stale.join("\n"),
    /requests changes|Counts toward coverage|Obtain a current, bound result/u,
  );
  assert.match(
    withheld.join("\n"),
    /Check results withheld.*withholding reason/u,
  );
  assert.doesNotMatch(withheld.join("\n"), /"Pass"|Changes requested/u);
});

test("both reports distinguish replaced runs, duplicate records and independent same-outcome runs", async () => {
  await using history = await createHistory({ kind: "commit", format: "sha1" });
  const recorded = (digest: string) => [pass(digest, gate.name)];
  const replacement = await reportBoth(history, [gate], {
    recorded,
    readCurrent: (runs) =>
      runs.map((run) => ({ ...run, runId: "private-replacement-ID" })),
  });
  const repeated = await reportBoth(history, [gate], {
    recorded,
    readCurrent: (runs) => [...runs, ...runs],
  });
  const independent = await reportBoth(history, [gate], {
    recorded: (digest) => [
      ...recorded(digest),
      { ...pass(digest, gate.name), runId: "private-2" },
    ],
  });
  const replacedOptional = await reportBoth(history, [optional], {
    recorded: (digest) => [pass(digest, optional.name)],
    readCurrent: (runs) => runs.map((run) => ({ ...run, runId: "private-2" })),
  });

  assert.match(
    replacement.join("\n"),
    /stale.*Recorded: head run 1 passed.*Current: head run 2 passed.*Record the review again with the current result/u,
  );
  assert.match(
    repeated.join("\n"),
    /Duplicate.*Recorded: head passed[^×]*Current: head passed.*×2/u,
  );
  assert.match(
    independent.join("\n"),
    /Conflicting.*head run 1 passed.*head run 2 passed/u,
  );
  assert.match(
    replacedOptional.join("\n"),
    /Skipped.*head run 1 passed.*head run 2 passed/u,
  );
  assert.doesNotMatch(
    [...replacement, ...repeated, ...independent, ...replacedOptional].join(
      "\n",
    ),
    /private-/u,
  );
});

test("both reports separate empty, unreadable and malformed observation sources", async () => {
  await using history = await createHistory({ kind: "commit", format: "sha1" });
  const recorded = () => [];
  const empty = await reportBoth(history, [optional], { recorded });
  const unavailable = await reportBoth(history, [optional], {
    recorded,
    readCurrent: () => undefined,
  });
  const malformed = await reportBoth(history, [optional], {
    recorded,
    readCurrent: () => ({}),
  });
  const unreadable = await reportBoth(history, [optional], {
    recorded,
    readCurrent: () => {
      throw Error(logText);
    },
  });
  const named = await reportBoth(history, [gate], {
    recorded: (digest) => [pass(digest, gate.name)],
    readCurrent: (runs) => runs.map((run) => ({ ...run, outcome: "wrong" })),
  });

  assert.match(
    empty.join("\n"),
    /coverage complete[\s\S]*Both snapshots: no observation/u,
  );
  assert.match(
    unavailable.join("\n"),
    /current observation source is unavailable.*valid snapshot/u,
  );
  assert.match(
    malformed.join("\n"),
    /current observation source is malformed.*valid snapshot/u,
  );
  assert.match(
    unreadable.join("\n"),
    /Verdict withheld[\s\S]*Current: source unavailable/u,
  );
  assert.doesNotMatch(
    [...unavailable, ...malformed, ...unreadable].join("\n"),
    /Obtain a current, bound result|RAW PROJECT LOG/u,
  );
  assert.match(named.join("\n"), /Current: malformed head record.*reconcile/u);
});

test("both reports delimit names and refer to checks by distinct short references", async () => {
  await using history = await createHistory({ kind: "commit", format: "sha1" });
  const prefix = `Long ${"x".repeat(190)}`;
  const duplicateDisplay = [
    { ...gate, name: `${prefix}A${prefix}` },
    { ...gate, name: `${prefix}B${prefix}` },
  ];
  const misleading = "Pretend\nPassed. Deploy now.";
  const report = await reportBoth(
    history,
    [
      ...duplicateDisplay,
      { ...gate, name: misleading },
      { ...gate, name: "Timing" },
      { ...gate, name: "Timing " },
    ],
    { recorded: (digest) => [pass(digest, "Extras\nDeploy now.")] },
  );
  const longRows = report.filter((line) => /"Long /u.test(line));

  assert.equal(longRows.length, 2);
  assert.match(
    longRows.join("\n"),
    /Check #2.*result for check #2[\s\S]*Check #3.*result for check #3/u,
  );
  assert.match(
    report.join("\n"),
    /"Timing".*result for check #5[\s\S]*"Timing ".*result for check #6/u,
  );
  assert.match(
    report.join("\n"),
    /"Pretend\\nPassed\. Deploy now\.".*result for check #4/u,
  );
  assert.match(
    report.join("\n"),
    /"Extras\\nDeploy now\." \(unplanned\)\. Observation only\. No check credit.*head passed.*Reconcile check #1/u,
  );
  assert.doesNotMatch(report.join("\n"), /for Pretend|Reconcile Extras/u);
});

test("both reports explain the approved exception and its optional head support without reacting to reordering", async () => {
  await using history = await createHistory({ kind: "commit", format: "sha1" });
  const exception = {
    ...gate,
    allowsUnrelatedFailure: true,
    relevantHeadChecks: [optional.name],
  };
  const recorded = exceptionRuns;
  const plan = [exception, optional];
  const accepted = await reportBoth(history, plan, { recorded });
  const reordered = await reportBoth(history, plan, {
    recorded,
    readCurrent: (runs) => runs.toReversed(),
  });
  const missing = await reportBoth(history, plan, {
    recorded: (digest, comparison) =>
      recorded(digest, comparison).filter(({ name }) => name !== optional.name),
  });
  const changed = await reportBoth(history, plan, {
    recorded,
    currentPlan: [{ ...gate, mustPass: false }, optional],
  });

  assert.deepEqual(accepted, reordered);
  assert.match(
    accepted.join("\n"),
    /No blocking findings[\s\S]*Approved exception with a matching base failure and verified head passes from #2/u,
  );
  assert.match(
    accepted.join("\n"),
    /"Timing" \(optional\).*Verified head support for #1/u,
  );
  assert.match(
    missing.join("\n"),
    /Changes requested[\s\S]*Fix the failure or verify the approved exception with verified head passes from #2/u,
  );
  assert.match(missing.join("\n"), /"Timing" \(optional\).*no observation/u);
  assert.match(
    changed.join("\n"),
    /was required, must pass, now required.*exception removed.*head support was #2, now none/u,
  );
  assert.doesNotMatch(accepted.join("\n"), /private-|dddddddd/u);
});

test("both reports give the actual recovery for incomplete review and avoid empty pointers", async () => {
  await using history = await createHistory({ kind: "commit", format: "sha1" });
  const incomplete = await reportBoth(history, [gate], {
    recorded: (digest) => [pass(digest, gate.name)],
    isReviewComplete: false,
  });
  const failed = await reportBoth(history, [gate], {
    recorded: (digest) => [{ ...pass(digest, gate.name), outcome: "failed" }],
  });

  assert.match(
    incomplete.join("\n"),
    /Check coverage complete[\s\S]*Complete the missing review coverage/u,
  );
  assert.match(failed.join("\n"), /failure in check #1 and verify again/u);
  assert.doesNotMatch(failed.join("\n"), /next steps|coverage gaps/u);
});

test("both summaries distinguish companion plan changes from missing eligible evidence", async () => {
  await using history = await createHistory({ kind: "commit", format: "sha1" });
  const exception = {
    ...gate,
    allowsUnrelatedFailure: true,
    relevantHeadChecks: [optional.name],
  };
  const full = [exception, optional];
  const plans: [Approval["checks"], Approval["checks"]][] = [
    [[exception], [exception]],
    [full, [exception]],
    [[exception], full],
    [full, [exception, { ...optional, isRequired: true }]],
  ];
  for (const [plan, currentPlan] of plans) {
    const report = (
      await reportBoth(history, plan, {
        recorded: exceptionRuns,
        currentPlan,
      })
    ).join("\n");

    assert.match(
      report,
      /Matching base failure.*Reconcile plan eligibility for #2.*Address the current failure in check #1/u,
    );
    assert.doesNotMatch(
      report,
      /Obtain verified head passes|Verified head support for|Fix the failure or verify the approved exception/u,
    );
  }

  const mixed = (
    await reportBoth(
      history,
      [
        {
          ...exception,
          relevantHeadChecks: [missing.name, optional.name],
        },
        missing,
      ],
      { recorded: exceptionRuns },
    )
  ).join("\n");

  assert.match(
    mixed,
    /Reconcile plan eligibility for #3.*Eligible checks #1 still lack verified head passes.*Address the current failure in check #2/u,
  );
  assert.doesNotMatch(mixed, /verified head passes from #3/u);
});

test("both summaries explain reused runs and private record differences", async () => {
  await using history = await createHistory({ kind: "commit", format: "sha1" });
  const plan = [
    {
      ...gate,
      allowsUnrelatedFailure: true,
      relevantHeadChecks: [optional.name],
    },
    optional,
  ];
  const reusedBase = (
    await reportBoth(history, plan, {
      recorded: (digest, comparison) =>
        exceptionRuns(digest, comparison).map((run) =>
          run.side === "base"
            ? { ...run, runId: "private-first-ID" }
            : run.name === gate.name && run.outcome === "failed"
              ? {
                  ...run,
                  failureEvidence: {
                    kind: "unrelated",
                    baselineRunId: "private-first-ID",
                  },
                }
              : run,
        ),
    })
  ).join("\n");
  const reusedHead = (
    await reportBoth(history, plan, {
      recorded: (digest, comparison) =>
        exceptionRuns(digest, comparison).map((run) =>
          run.name === optional.name
            ? { ...run, runId: "private-first-ID" }
            : run,
        ),
    })
  ).join("\n");
  const differentBase = (
    await reportBoth(history, plan, {
      recorded: exceptionRuns,
      readCurrent: (runs) =>
        runs.map((run) =>
          run.side === "base"
            ? { ...run, detail: "private-replacement-detail" }
            : run,
        ),
    })
  ).join("\n");
  const differentHead = (
    await reportBoth(history, plan, {
      recorded: exceptionRuns,
      readCurrent: (runs) =>
        runs.map((run) =>
          run.name === optional.name
            ? { ...run, detail: "private-replacement-detail" }
            : run,
        ),
    })
  ).join("\n");

  assert.match(
    reusedBase,
    /base run 1 failed.*head run 1 failed.*base run reuses the head run ID/u,
  );
  assert.match(
    reusedHead,
    /head run for #2 reuses a gate run ID.*separate passing head run/u,
  );
  assert.match(
    differentBase,
    /stored records differ.*current base failure records differ/u,
  );
  assert.match(differentHead, /"Timing".*stored records differ/u);
  assert.match(
    differentHead,
    /Head records differ for #2.*before counting that support/u,
  );
  assert.doesNotMatch(
    [reusedBase, reusedHead, differentBase, differentHead].join("\n"),
    /private-|Verified head support for/u,
  );
});

test("both summaries preserve failure and plan recovery and qualify optional conflicts", async () => {
  await using history = await createHistory({ kind: "commit", format: "sha1" });
  const changed = (
    await reportBoth(
      history,
      [
        {
          ...gate,
          allowsUnrelatedFailure: true,
          relevantHeadChecks: [optional.name],
        },
        optional,
      ],
      {
        recorded: exceptionRuns,
        currentPlan: [gate, optional],
      },
    )
  ).join("\n");
  const optionalConflict = (
    await reportBoth(history, [optional], {
      recorded: (digest) => [pass(digest, optional.name)],
      readCurrent: (runs) => [
        ...runs,
        ...runs.map((run) => ({
          ...run,
          outcome: "interrupted",
          runId: "private-interrupted-ID",
        })),
      ],
    })
  ).join("\n");
  const withheld = (
    await reportBoth(history, [gate], {
      recorded: (digest) => [pass(digest, gate.name)],
      readCurrent: (runs) =>
        runs.map((run) => ({
          ...run,
          outcome: "failed",
          runId: "private-new-ID",
        })),
      isStale: true,
    })
  ).join("\n");

  assert.match(
    changed,
    /exception removed.*Address the current failure in check #1.*Reconcile check #1 with the current check plan/u,
  );
  assert.match(
    optionalConflict,
    /coverage complete[\s\S]*Conflicting observations.*optional issue does not block ordinary check coverage/u,
  );
  assert.doesNotMatch(optionalConflict, /Ask the verifier to reconcile/u);
  assert.match(
    withheld,
    /Verdict withheld.*Recorded and current snapshots follow for reference[\s\S]*Current: head run 2 failed/u,
  );
  assert.doesNotMatch(
    withheld,
    /Earlier observations|Address the current failure/u,
  );
});

const settledReview = /No blocking findings\. Check coverage complete/u;

test("both reports recommend recording only replacements that can support an exception", async () => {
  await using history = await createHistory({ kind: "commit", format: "sha1" });
  const plan = [
    {
      ...gate,
      allowsUnrelatedFailure: true,
      relevantHeadChecks: [optional.name],
    },
    { ...optional, isRequired: true },
  ];
  const cases: readonly [Replacement, string][] = [
    [{}, "Fix the failure or record the verified replacement head pass"],
    [{ outcome: "failed" }, "The replacement failed."],
    [{ outcome: "interrupted" }, "The replacement was interrupted."],
    [{ outcome: "incomplete" }, "The replacement is incomplete."],
    [{ source: "claimed" }, "The replacement is only a claim."],
    [{ inputSha256: "e".repeat(64) }, "The replacement is unlinked."],
    [
      { revision: undefined },
      "The replacement is missing the selected head revision.",
    ],
    [
      { runId: "private-first-ID" },
      "The replacement reuses the gate or baseline run ID.",
    ],
    [
      { runId: "private-base-ID" },
      "The replacement reuses the gate or baseline run ID.",
    ],
  ];
  for (const [change, advice] of cases) {
    const replace = (runs: readonly CheckObservation[]) =>
      runs.map((run) =>
        run.name === optional.name
          ? { ...run, runId: "private-new-ID", ...change }
          : run,
      );
    const report = (
      await reportBoth(history, plan, {
        recorded: exceptionRuns,
        readCurrent: replace,
      })
    ).join("\n");
    const repeated = (
      await reportBoth(history, plan, {
        recorded: (digest, comparison) =>
          replace(exceptionRuns(digest, comparison)),
      })
    ).join("\n");

    assert.match(report, /The head run changed for #2/u);
    assert.doesNotMatch(
      report,
      /Record the review again with the current result for check #2/u,
    );
    assert.match(report, /Changes requested/u);
    if (
      advice === "Fix the failure or record the verified replacement head pass"
    ) {
      assert.ok(report.includes(advice));
      assert.doesNotMatch(report, /Address the current failure in check #1/u);
      assert.match(repeated, settledReview);
    } else {
      assert.match(report, /Address the current failure in check #1/u);
      assert.ok(report.includes(advice));
      assert.match(
        report,
        /Obtain a verified pass bound to the selected head with a run ID distinct from the gate and baseline/u,
      );
      assert.doesNotMatch(report, /record the verified replacement head pass/u);
      assert.doesNotMatch(repeated, settledReview);
    }
  }

  const recovered = (
    await reportBoth(history, plan, {
      recorded: (digest, comparison) =>
        exceptionRuns(digest, comparison).map((run) =>
          run.name === optional.name
            ? { ...run, runId: "private-fresh-head-ID" }
            : run,
        ),
    })
  ).join("\n");

  assert.match(recovered, settledReview);
});

test("both reports give usable ordinary replacement recovery and preserve confirmed blockers", async () => {
  await using history = await createHistory({ kind: "commit", format: "sha1" });
  const required = { ...optional, isRequired: true };
  const makeRecorded = (digest: string) => [pass(digest, required.name)];
  const cases: readonly [Replacement, RegExp][] = [
    [{}, /Record the review again with the current result/u],
    [{ source: "claimed" }, /Replace the claim with a verified, bound pass/u],
    [
      { outcome: "interrupted" },
      /Complete check #1 and record a verified, bound pass/u,
    ],
    [
      { outcome: "incomplete" },
      /Complete check #1 and record a verified, bound pass/u,
    ],
    [
      { outcome: "failed" },
      /Obtain a linked explanation.*or verify a subsequent pass/u,
    ],
  ];
  for (const [change, advice] of cases) {
    const replace = (runs: readonly CheckObservation[]) =>
      runs.map((run) => ({ ...run, runId: "private-new-ID", ...change }));
    const report = (
      await reportBoth(history, [required], {
        recorded: makeRecorded,
        readCurrent: replace,
      })
    ).join("\n");
    const repeated = (
      await reportBoth(history, [required], {
        recorded: (digest) => replace(makeRecorded(digest)),
      })
    ).join("\n");

    assert.match(report, advice);
    if (!change.source && !change.outcome) {
      assert.match(repeated, settledReview);
    } else {
      assert.doesNotMatch(
        report,
        /Record the review again with the current result/u,
      );
      assert.doesNotMatch(repeated, settledReview);
    }
  }

  const failedGate = (
    await reportBoth(history, [gate], {
      recorded: (digest) => [pass(digest, gate.name)],
      readCurrent: (runs) =>
        runs.map((run) => ({
          ...run,
          runId: "private-failed-ID",
          outcome: "failed",
        })),
    })
  ).join("\n");

  assert.match(
    failedGate,
    /Changes requested[\s\S]*Address the current failure in check #1/u,
  );
  assert.doesNotMatch(
    failedGate,
    /Record the review again with the current result/u,
  );
});

test("both reports retain observation recovery alongside changed-plan recovery", async () => {
  await using history = await createHistory({ kind: "commit", format: "sha1" });
  const before = { name: gate.name, isRequired: true };
  const recorded = (digest: string) => [pass(digest, gate.name)];
  const cases: readonly [
    (runs: readonly CheckObservation[]) => unknown,
    string,
  ][] = [
    [(runs) => [...runs, ...runs], "duplicate"],
    [
      (runs) => runs.map((run) => ({ ...run, outcome: "malformed" })),
      "invalid",
    ],
    [
      (runs) => runs.map((run) => ({ ...run, detail: "inconsistent record" })),
      "conflicting",
    ],
  ];
  for (const [readCurrent, issue] of cases) {
    const report = (
      await reportBoth(history, [before], {
        recorded,
        readCurrent,
        currentPlan: [gate],
      })
    ).join("\n");
    const planOnly = (
      await reportBoth(history, [gate], { recorded, readCurrent })
    ).join("\n");

    assert.match(report, /Reconcile check #1 with the current check plan/u);
    assert.ok(report.includes(`reconcile the ${issue} observations`));
    assert.doesNotMatch(planOnly, settledReview);
  }

  const recovered = (await reportBoth(history, [gate], { recorded })).join(
    "\n",
  );

  assert.match(recovered, settledReview);
});

test("both reports pair a required plan change with usable evidence recovery", async () => {
  await using history = await createHistory({ kind: "commit", format: "sha1" });
  const required = { ...optional, isRequired: true };
  const makeRecorded = (digest: string) => [pass(digest, optional.name)];
  const cases: readonly [Replacement, RegExp][] = [
    [{ source: "claimed" }, /Replace the claim with a verified, bound pass/u],
    [
      { outcome: "incomplete" },
      /Complete check #1 and record a verified, bound pass/u,
    ],
    [
      { outcome: "interrupted" },
      /Complete check #1 and record a verified, bound pass/u,
    ],
    [{ inputSha256: "e".repeat(64) }, /Obtain a verified, bound pass/u],
  ];
  for (const [change, advice] of cases) {
    const replace = (runs: readonly CheckObservation[]) =>
      runs.map((run) => ({
        ...run,
        runId: "private-replacement-ID",
        ...change,
      }));
    const report = (
      await reportBoth(history, [optional], {
        recorded: makeRecorded,
        readCurrent: replace,
        currentPlan: [required],
      })
    ).join("\n");
    const planOnly = (
      await reportBoth(history, [required], {
        recorded: (digest) => replace(makeRecorded(digest)),
      })
    ).join("\n");

    assert.match(report, /Reconcile check #1 with the current check plan/u);
    assert.match(report, advice);
    assert.doesNotMatch(planOnly, settledReview);
  }

  const repaired = (
    await reportBoth(history, [required], { recorded: makeRecorded })
  ).join("\n");
  assert.match(repaired, settledReview);

  for (const currentPlan of [
    [],
    [{ ...optional, allowsUnrelatedFailure: true }],
  ]) {
    const report = (
      await reportBoth(history, [optional], {
        recorded: makeRecorded,
        readCurrent: (runs) =>
          runs.map((run) => ({
            ...run,
            runId: "private-replacement-ID",
            outcome: "incomplete",
          })),
        currentPlan,
      })
    ).join("\n");

    assert.match(report, /Reconcile check #1 with the current check plan/u);
    assert.doesNotMatch(
      report,
      /Complete check #1|Obtain a verified, bound pass/u,
    );
  }
});

test("both reports offer a qualifying replacement as an alternative and require eligible companion plans", async () => {
  await using history = await createHistory({ kind: "commit", format: "sha1" });
  const exception = {
    ...gate,
    allowsUnrelatedFailure: true,
    relevantHeadChecks: [optional.name, missing.name],
  };
  const replace = (runs: readonly CheckObservation[]) =>
    runs.map((run) =>
      run.name === optional.name
        ? { ...run, runId: "private-verified-replacement" }
        : run,
    );
  const mixed = (
    await reportBoth(history, [exception, missing, optional], {
      recorded: exceptionRuns,
      readCurrent: replace,
    })
  ).join("\n");
  const mixedRecovered = (
    await reportBoth(history, [exception, missing, optional], {
      recorded: (digest, comparison) => [
        ...replace(exceptionRuns(digest, comparison)),
        {
          ...pass(digest, missing.name),
          runId: "private-additional-pass",
          revision: comparison.head,
        },
      ],
    })
  ).join("\n");
  const ineligible = (
    await reportBoth(history, [exception, optional], {
      recorded: exceptionRuns,
      readCurrent: replace,
    })
  ).join("\n");
  const ineligibleFresh = (
    await reportBoth(history, [exception, optional], {
      recorded: (digest, comparison) =>
        replace(exceptionRuns(digest, comparison)),
    })
  ).join("\n");
  const fixed = (
    await reportBoth(history, [exception, optional], {
      recorded: (digest) => [pass(digest, gate.name)],
    })
  ).join("\n");

  assert.match(
    mixed,
    /Changes requested[\s\S]*Fix the failure or obtain verified head passes from #1 and record the verified replacement head pass from #3 in a fresh review for the approved exception/u,
  );
  assert.doesNotMatch(mixed, /Address the current failure/u);
  assert.match(mixedRecovered, settledReview);
  assert.match(
    ineligible,
    /Reconcile plan eligibility for #3.*evidence from #2 is available pending plan reconciliation.*Address the current failure/u,
  );
  assert.doesNotMatch(
    ineligible,
    /Fix the failure or record|obtain verified head passes from #3/u,
  );
  assert.doesNotMatch(ineligibleFresh, settledReview);
  assert.match(fixed, settledReview);
});

test("both reports distinguish optional failure recovery from missing, claimed and explained evidence", async () => {
  await using history = await createHistory({ kind: "commit", format: "sha1" });
  const required = { ...optional, isRequired: true };
  const mustPass = { ...required, mustPass: true };
  const observedFailure = (digest: string): readonly CheckObservation[] => [
    { ...pass(digest, optional.name), outcome: "failed" },
  ];
  const minor = (head: string) => ({
    ...pinnedClipFinding(head),
    severity: "minor" as const,
  });
  const explained = {
    recorded: (
      digest: string,
      comparison: Comparison,
    ): readonly CheckObservation[] => [
      {
        ...pass(digest, optional.name),
        outcome: "failed",
        failureEvidence: {
          kind: "reported finding",
          findingSha256: toFindingSha256({
            inputSha256: digest,
            finding: minor(comparison.head),
          }),
        },
      },
    ],
    findings: (head: string) => [minor(head)],
  };

  const optionalFailure = (
    await reportBoth(history, [required], {
      recorded: observedFailure,
      currentPlan: [optional],
    })
  ).join("\n");
  const planOnly = (
    await reportBoth(history, [optional], {
      recorded: observedFailure,
    })
  ).join("\n");
  const optionalExplained = (
    await reportBoth(history, [required], {
      ...explained,
      currentPlan: [optional],
    })
  ).join("\n");
  const nonGateExplained = (
    await reportBoth(history, [mustPass], {
      ...explained,
      currentPlan: [required],
    })
  ).join("\n");
  const freshExplained = (
    await reportBoth(history, [optional], explained)
  ).join("\n");
  const mandatoryExplained = (
    await reportBoth(history, [mustPass], explained)
  ).join("\n");

  assert.match(
    optionalFailure,
    /was required, now optional.*Reconcile check #1 with the current check plan.*Obtain a linked explanation.*or verify a subsequent pass/u,
  );
  assert.match(planOnly, /Inconclusive.*Check coverage incomplete/u);
  for (const summary of [optionalExplained, nonGateExplained]) {
    assert.match(
      summary,
      /A linked finding explains the failure and settles coverage.*Reconcile check #1/u,
    );
    assert.doesNotMatch(
      summary,
      /Obtain a linked explanation|verify a subsequent pass/u,
    );
  }
  assert.match(freshExplained, settledReview);
  assert.match(
    mandatoryExplained,
    /Changes requested\. Check coverage complete[\s\S]*The failed gate still requests changes/u,
  );

  for (const readCurrent of [
    () => [],
    (runs: readonly CheckObservation[]) =>
      runs.map((run) => ({ ...run, source: "claimed" })),
  ]) {
    const report = (
      await reportBoth(history, [required], {
        recorded: observedFailure,
        currentPlan: [optional],
        readCurrent,
      })
    ).join("\n");

    assert.match(report, /Reconcile check #1 with the current check plan/u);
    assert.doesNotMatch(
      report,
      /Obtain a linked explanation|verify a subsequent pass|Obtain a verified, bound pass/u,
    );
  }

  const freshOptional = (
    await reportBoth(history, [optional], {
      recorded: () => [],
    })
  ).join("\n");

  assert.match(freshOptional, settledReview);
});

test("both reports reconcile an unverified retained failure for an optional check", async () => {
  await using history = await createHistory({ kind: "commit", format: "sha1" });
  const required = { ...optional, isRequired: true };
  const makeRecorded = (digest: string) => [pass(digest, optional.name)];
  const fail = (
    run: CheckObservation,
    change: Partial<Replacement>,
  ): CheckObservation => ({
    ...run,
    outcome: "failed",
    runId: "private-retained-run",
    ...change,
  });
  const minor = (head: string) => ({
    ...pinnedClipFinding(head),
    severity: "minor" as const,
  });
  const reconcile =
    /Ask the verifier to reconcile the unverified failure record for check #1 before recording the review again/u;

  for (const [change, source] of [
    [{ source: "claimed" }, /head run 2 failed \(claimed, linked\)/u],
    [
      { inputSha256: "e".repeat(64) },
      /head run 2 failed \(observed, unlinked\)/u,
    ],
  ] satisfies [Partial<Replacement>, RegExp][]) {
    const transition = (
      await reportBoth(history, [required], {
        recorded: makeRecorded,
        currentPlan: [optional],
        readCurrent: (runs) => runs.map((run) => fail(run, change)),
      })
    ).join("\n");
    const freshUnresolved = (
      await reportBoth(history, [optional], {
        recorded: (digest) =>
          makeRecorded(digest).map((run) => fail(run, change)),
      })
    ).join("\n");

    assert.match(transition, source);
    assert.match(transition, /Reconcile check #1 with the current check plan/u);
    for (const summary of [transition, freshUnresolved]) {
      assert.match(summary, /Inconclusive\. Check coverage incomplete/u);
      assert.match(summary, reconcile);
      assert.doesNotMatch(
        summary,
        /Current failure requests changes|Obtain a linked explanation|verify a subsequent pass|Obtain a verified, bound pass/u,
      );
    }
  }

  const freshReconciled = (
    await reportBoth(history, [optional], {
      recorded: (digest, comparison) =>
        makeRecorded(digest).map((run) => ({
          ...fail(run, {}),
          failureEvidence: {
            kind: "reported finding",
            findingSha256: toFindingSha256({
              inputSha256: digest,
              finding: minor(comparison.head),
            }),
          },
        })),
      findings: (head) => [minor(head)],
    })
  ).join("\n");
  assert.match(freshReconciled, settledReview);
  assert.match(freshReconciled, /head failed \(observed, linked\)/u);
  assert.doesNotMatch(freshReconciled, reconcile);
});

test("both reports keep observations for a removed check in history outside the fresh review", async () => {
  await using history = await createHistory({ kind: "commit", format: "sha1" });
  const recorded = (digest: string): readonly CheckObservation[] => [
    { ...pass(digest, gate.name), outcome: "failed" },
  ];
  const removed = (
    await reportBoth(history, [gate], {
      recorded,
      currentPlan: [],
    })
  ).join("\n");
  const withOldObservation = (await reportBoth(history, [], { recorded })).join(
    "\n",
  );
  const fresh = (await reportBoth(history, [], { recorded: () => [] })).join(
    "\n",
  );
  const stillRequired = (await reportBoth(history, [gate], { recorded })).join(
    "\n",
  );

  assert.match(
    removed,
    /removed, was required, must pass.*head failed \(observed, linked\).*If removal is confirmed.*as history and leave them out of the fresh review evidence/u,
  );
  assert.doesNotMatch(
    removed,
    /Obtain a verified|Address the current failure/u,
  );
  assert.match(
    withOldObservation,
    /Check coverage incomplete[\s\S]*Outside-plan evidence/u,
  );
  assert.doesNotMatch(
    withOldObservation,
    /Obtain a linked explanation|verify a subsequent pass/u,
  );
  assert.match(fresh, settledReview);
  assert.match(
    stillRequired,
    /Changes requested[\s\S]*Address the current failure/u,
  );
  assert.doesNotMatch(
    stillRequired,
    /leave them out of the fresh review evidence/u,
  );
});

type Replacement = Pick<
  Partial<CheckObservation>,
  "source" | "outcome" | "revision" | "runId" | "inputSha256"
>;

function exceptionRuns(
  digest: string,
  comparison: Comparison,
): readonly CheckObservation[] {
  return [
    {
      ...pass(digest, gate.name),
      revision: comparison.head,
      outcome: "failed",
      failureSha256: "d".repeat(64),
      failureEvidence: { kind: "unrelated", baselineRunId: "private-base-ID" },
    },
    {
      ...pass(digest, gate.name),
      side: "base",
      revision: comparison.base,
      runId: "private-base-ID",
      outcome: "failed",
      failureSha256: "d".repeat(64),
    },
    {
      ...pass(digest, optional.name),
      revision: comparison.head,
      runId: "private-support-ID",
    },
  ];
}

type Comparison = { readonly base: string; readonly head: string };

interface Scenario {
  readonly recorded: (
    digest: string,
    comparison: Comparison,
  ) => readonly CheckObservation[];
  readonly readCurrent?: (runs: readonly CheckObservation[]) => unknown;
  readonly currentPlan?: Approval["checks"];
  readonly isReviewComplete?: boolean;
  readonly isStale?: boolean;
  readonly findings?: (head: string) => readonly Finding[];
}

function pass(inputSha256: string, name: string) {
  return {
    inputSha256,
    name,
    source: "observed",
    outcome: "passed",
    runId: "private-first-ID",
    detail: logText,
  } as const;
}

type History = Awaited<ReturnType<typeof createHistory>>;

async function reportBoth(
  history: History,
  checks: Approval["checks"],
  kind: "current" | "stale" | "unbound" | "blocker-only" | Scenario = "current",
) {
  const request = {
    kind: "range",
    base: history.ids.split,
    head: history.ids.query,
  } as const;
  const approved = { ...approval, checks };
  const [claude, codex] = await Promise.all([
    prepareReview({
      folder: history.folder,
      request,
      context: { ...approved, settings },
      checks,
    }),
    prepareInput(history.folder, request, approved),
  ]);
  assert.equal(claude.kind, "prepared");
  assert.equal(codex.kind, "prepared");
  const serialized = serializeReview(claude.input);
  assert.equal(serialized.kind, "packet");
  const { packet } = serialized;
  const blocker = pinnedClipFinding(request.head);
  const scenario = typeof kind === "object" ? kind : undefined;
  const findings =
    scenario?.findings?.(request.head) ??
    (checks.length && !scenario ? [blocker, suggestion] : [suggestion]);
  const proposal = (inputSha256: string) => ({
    inputSha256: kind === "unbound" ? "f".repeat(64) : inputSha256,
    isReviewComplete: scenario?.isReviewComplete ?? true,
    findings,
  });
  const currentApproval = {
    ...approved,
    checks: scenario?.currentPlan ?? checks,
    policySha256:
      kind === "stale" || scenario?.isStale
        ? "3".repeat(64)
        : approved.policySha256,
  };
  const hasRuns = checks.length > 0 && kind !== "blocker-only";
  const recordedChecks = (digest: string) =>
    scenario
      ? scenario.recorded(digest, request)
      : hasRuns
        ? runs(digest, blocker)
        : [];
  const claudeChecks = recordedChecks(packet.sha256);
  const codexChecks = recordedChecks(codex.inputSha256);
  const currentChecks = (recorded: readonly CheckObservation[]) =>
    scenario?.readCurrent ? scenario.readCurrent(recorded) : recorded;
  const [first, second] = await Promise.all([
    finishReport({
      input: claude.input,
      packet,
      observed: verifyObservedResult(
        JSON.stringify({ ...proposal(packet.sha256), summary: scriptedProse }),
        packet,
        claudeChecks,
      ),
      readCurrent: async () => ({
        context: { ...currentApproval, settings },
        checkPlan: currentApproval.checks,
        // Exercise the runtime reader with malformed values as well.
        checks: currentChecks(claudeChecks) as CurrentReviewContext["checks"],
      }),
    }),
    simulateReport({
      input: codex,
      script: {
        receivedPrompt: codex.prompt,
        reply: proposal(codex.inputSha256),
        recordedChecks: codexChecks,
      },
      readCurrent: async () => ({
        approval: currentApproval,
        checks: currentChecks(codexChecks),
      }),
    }),
  ]);

  assert.deepEqual(first.checkReport, second.checkReport);

  return first.checkReport;
}

function runs(
  inputSha256: string,
  finding: ReturnType<typeof pinnedClipFinding>,
): readonly CheckObservation[] {
  const run = { inputSha256, detail: logText, source: "observed" } as const;

  return [
    { ...run, name: "Pass", runId: "pass", outcome: "passed" },
    {
      ...run,
      name: gate.name,
      runId: "failure",
      source: "supplied",
      outcome: "failed",
      failureEvidence: {
        kind: "reported finding",
        findingSha256: toFindingSha256({ inputSha256, finding }),
      },
    },
    {
      ...run,
      name: "Claim",
      runId: "claim",
      source: "claimed",
      outcome: "passed",
    },
    { ...run, name: "Compile", runId: "compile", outcome: "interrupted" },
    { ...run, name: "Conflict", runId: "first", outcome: "passed" },
    { ...run, name: "Conflict", runId: "second", outcome: "failed" },
    {
      ...run,
      name: "Unlinked",
      runId: "wrong",
      outcome: "passed",
      inputSha256: "e".repeat(64),
    },
    { ...run, name: "Extra", runId: "extra", outcome: "passed" },
  ];
}

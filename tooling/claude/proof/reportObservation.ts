import assert from "node:assert/strict";
import { createHistory } from "../../selection/testing/history/createHistory.ts";
import {
  findNativeReply,
  handBackCheck,
  type NativeInvocation,
  recordNativeInvocation,
} from "../nativeInvocation.ts";
import {
  type PrepareReviewInput,
  prepareReview,
  type ReviewInput,
} from "../prepareReview.ts";
import { type ReviewPacket, serializeReview } from "../reviewPacket.ts";
import {
  finishReport,
  type ObservedResult,
  type Proposal,
  type ReviewDisposition,
  verifyNativeResult,
  verifyObservedResult,
} from "../reviewReport.ts";
import { log } from "./endpoint.ts";
import { toProofContext } from "./proofContext.ts";
import type { ApprovedAssets } from "./verifyAssets.ts";

type VerifiedResult = Extract<ObservedResult, { kind: "verified" }>;
type Phase = "before-call" | "pending";

interface ReviewFixture {
  readonly input: ReviewInput;
  readonly packet: ReviewPacket;
  readonly proposal: Proposal;
}

export async function verifyReportObservation(
  assets: ApprovedAssets,
): Promise<void> {
  assert.equal(process.env.ALLOW_FIXTURE_COMMITS, "yes");
  await using history = await createHistory({ kind: "commit", format: "sha1" });
  delete process.env.ALLOW_FIXTURE_COMMITS;
  const head = "refs/heads/observation-head";
  await history.point(head, "query");
  const options = {
    folder: history.folder,
    request: { kind: "range", base: history.ids.split, head },
    checks: [],
    context: toProofContext({
      assets,
      requirements: [
        "Pinned clips may be included only if they are not muted.",
      ],
      runtimeVersion: "report regression fixture",
      route: "delegated",
      hasSessionLimit: false,
    }),
  } satisfies PrepareReviewInput;
  const preparation = await prepareReview(options);
  assert.equal(preparation.kind, "prepared");
  const { input } = preparation;
  const encoded = serializeReview(input);
  assert.equal(encoded.kind, "packet");
  const { packet } = encoded;
  const proposal: Proposal = {
    inputSha256: packet.sha256,
    isReviewComplete: true,
    findings: [
      {
        kind: "blocker",
        location: "src/pinned.sql:1",
        impact: "The query can return muted clips.",
        nextStep: "Exclude muted clips in the query.",
      },
    ],
    summary: "Approved to merge. No problems.",
  };
  const fixture = { input, packet, proposal };
  const observed = observe(fixture);
  const reportArgs = {
    input,
    packet,
    readCurrent: () =>
      Promise.resolve({ context: input, checkPlan: input.checks, checks: [] }),
  };
  const current = await finishReport({ ...reportArgs, observed });
  assert.equal(current.kind, "review");
  assert.equal(current.result.verdict, "Changes requested");
  assert.deepEqual(current.evidence.currentFindings, proposal.findings);
  assert.ok(!JSON.stringify(current).includes(proposal.summary));
  await verifyNativeReceipts(options, proposal);

  const before = await exerciseEdits(fixture, "before-call");
  const pending = await exerciseEdits(fixture, "pending");
  const currentJson = JSON.stringify(current);
  const postEdits = [
    Reflect.set(observed.proposal, "isReviewComplete", false),
    Reflect.set(observed.proposal, "summary", "Changed after report return."),
    Reflect.set(observed.proposal, "inputSha256", "0".repeat(64)),
    Reflect.set(observed, "proposal", alteredProposal(proposal)),
  ];
  const returnedStable = JSON.stringify(current) === currentJson;
  current.result.verdict = "Inconclusive";
  const returnedDetached = observed.proposal.summary === proposal.summary;

  const forged = { ...observe(fixture), proposal: alteredProposal(proposal) };
  const copied = await finishReport({ ...reportArgs, observed: forged });
  await history.point(head, "pinned");
  const stale = await finishReport({
    ...reportArgs,
    observed: observe(fixture),
  });

  log("proposal-timing", {
    beforeCall: {
      accepted: before.edits,
      reports: before.reports.map(toOutcome),
    },
    pending: {
      accepted: pending.edits,
      reports: pending.reports.map(toOutcome),
    },
    postReturn: { accepted: postEdits, returnedStable, returnedDetached },
    copiedWrapper: toOutcome(copied),
    stale: toOutcome(stale),
  });

  assert.ok(Object.isFrozen(observed) && Object.isFrozen(observed.proposal));
  assert.ok(
    [...before.edits, ...pending.edits, ...postEdits].every(
      (accepted) => !accepted,
    ),
  );
  for (const result of [...before.reports, ...pending.reports]) {
    assert.equal(result.kind, "review");
    assert.equal(result.result.verdict, "Changes requested");
    assert.deepEqual(result.evidence.currentFindings, proposal.findings);
  }
  assert.ok(returnedStable && returnedDetached);
  assert.equal(copied.kind, "withheld");
  assert.match(copied.reason, /verification/);
  assert.ok(
    stale.kind === "withheld" &&
      "freshness" in stale &&
      stale.freshness.kind === "stale",
  );
  assert.ok(!Object.hasOwn(stale, "result"));
}

async function verifyNativeReceipts(
  options: PrepareReviewInput,
  proposal: Proposal,
): Promise<void> {
  const prepared = await prepareReview({
    ...options,
    checks: [{ name: handBackCheck, isRequired: true }],
  });
  assert.equal(prepared.kind, "prepared");
  const { input } = prepared;
  const encoded = serializeReview(input);
  assert.equal(encoded.kind, "packet");
  const { packet } = encoded;
  const boundProposal = { ...proposal, inputSha256: packet.sha256 };
  const raw = JSON.stringify(boundProposal, null, 2);
  const event = recordNativeInvocation(packet, raw);
  const observed = verifyNativeResult(event);
  const args = { input, packet, observed };
  const read = (nativeInvocation?: NativeInvocation) => () =>
    Promise.resolve({
      context: input,
      checkPlan: input.checks,
      checks: [],
      nativeInvocation,
    });

  const exact = await finishReport({ ...args, readCurrent: read(event) });
  assert.equal(exact.kind, "review");
  assert.equal(exact.result.verdict, "Changes requested");
  assert.equal(exact.evidence.checks.at(0)?.status, "passed");

  const repeated = recordNativeInvocation(packet, raw);
  assert.equal(
    findNativeReply(repeated)?.check.detail,
    findNativeReply(event)?.check.detail,
  );
  assert.notEqual(
    findNativeReply(repeated)?.check.runId,
    findNativeReply(event)?.check.runId,
  );
  const substituted = await finishReport({
    ...args,
    readCurrent: read(repeated),
  });
  const copied = await finishReport({
    ...args,
    readCurrent: read({ ...event }),
  });
  const missing = await finishReport({ ...args, readCurrent: read() });
  const cleanReply = JSON.stringify(alteredProposal(boundProposal));
  const detached = findNativeReply(event)?.check;
  assert.ok(detached);
  const replacement = await finishReport({
    ...args,
    observed: verifyObservedResult(cleanReply, packet, [detached]),
    readCurrent: read(event),
  });
  const wrongEvent = recordNativeInvocation(packet, cleanReply);
  const wrongReply = await finishReport({
    ...args,
    observed: verifyNativeResult(wrongEvent),
    readCurrent: read(event),
  });
  const copiedForVerification = verifyNativeResult({ ...event });
  assert.equal(copiedForVerification.kind, "rejected");
  assert.equal(substituted.kind, "withheld");
  assert.equal(copied.kind, "withheld");
  assert.equal(missing.kind, "withheld");
  assert.equal(replacement.kind, "withheld");
  assert.equal(wrongReply.kind, "withheld");
  log("native-invocation-binding", {
    exact: toOutcome(exact),
    substituted,
    copied,
    missing,
    replacement,
    wrongReply,
  });
}

function observe({ packet, proposal }: ReviewFixture): VerifiedResult {
  const observed = verifyObservedResult(JSON.stringify(proposal), packet);
  assert.equal(observed.kind, "verified");
  return observed;
}

async function exerciseEdits(fixture: ReviewFixture, phase: Phase) {
  const { input, packet, proposal } = fixture;
  const text = observe(fixture);
  const digest = observe(fixture);
  const wrapper = observe(fixture);
  const argumentsForReports = [text, digest, wrapper].map((observed) => ({
    input,
    packet,
    observed,
    readCurrent: () =>
      Promise.resolve({ context: input, checkPlan: input.checks, checks: [] }),
  }));
  // The pending path starts finishReport in this continuation, then edits
  // synchronously before any promise continuation can process the result.
  const pending =
    phase === "pending" ? argumentsForReports.map(finishReport) : undefined;
  const edits = [
    Reflect.set(text.proposal, "verdict", "No blocking findings"),
    Reflect.set(
      text.proposal,
      "summary",
      "Changed during the freshness check.",
    ),
    Reflect.set(digest.proposal, "inputSha256", "0".repeat(64)),
    Reflect.set(wrapper, "proposal", alteredProposal(proposal)),
  ];
  const reports = await Promise.all(
    pending ?? argumentsForReports.map(finishReport),
  );
  return { edits, reports };
}

function alteredProposal(proposal: Proposal): Proposal {
  return {
    ...proposal,
    findings: [],
    summary: "Replaced the parsed proposal.",
  };
}

function toOutcome(report: ReviewDisposition) {
  return report.kind === "review"
    ? {
        kind: report.kind,
        verdict: report.result.verdict,
        inputSha256: report.result.inputSha256,
      }
    : {
        kind: report.kind,
        reason: report.reason,
        freshness: "freshness" in report ? report.freshness.kind : undefined,
      };
}

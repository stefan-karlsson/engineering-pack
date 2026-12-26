import assert from "node:assert/strict";
import { createHistory } from "../../selection/testing/history/createHistory.ts";
import { prepareReview, type ReviewInput } from "../prepareReview.ts";
import { type ReviewPacket, serializeReview } from "../reviewPacket.ts";
import {
  finishReport,
  type ObservedResult,
  type Proposal,
  type ReviewDisposition,
  verifyObservedResult,
} from "../reviewReport.ts";
import { log } from "./endpoint.ts";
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
  const preparation = await prepareReview({
    folder: history.folder,
    request: { kind: "range", base: history.ids.split, head },
    requirements: ["Pinned clips may be included only if they are not muted."],
    packVersion: assets.packVersion,
    packDigest: assets.packDigest,
    runtimeVersion: "report observation fixture",
    route: "delegated",
    hasSessionLimit: false,
  });
  assert.equal(preparation.kind, "prepared");
  const { input } = preparation;
  const encoded = serializeReview(input);
  assert.equal(encoded.kind, "packet");
  const { packet } = encoded;
  const proposal: Proposal = {
    inputSha256: packet.sha256,
    verdict: "Changes requested",
    summary: "Require the mute exclusion in the query.",
  };
  const fixture = { input, packet, proposal };
  const observed = observe(fixture);
  const current = await finishReport({ input, packet, observed });
  assert.equal(current.kind, "review");
  assert.deepEqual(current.result, proposal);

  const before = await exerciseEdits(fixture, "before-call");
  const pending = await exerciseEdits(fixture, "pending");
  const currentJson = JSON.stringify(current);
  const postEdits = [
    Reflect.set(observed.proposal, "verdict", "No blocking findings"),
    Reflect.set(observed.proposal, "summary", "Changed after report return."),
    Reflect.set(observed.proposal, "inputSha256", "0".repeat(64)),
    Reflect.set(observed, "proposal", alteredProposal(proposal)),
  ];
  const returnedStable = JSON.stringify(current) === currentJson;
  current.result.summary = "Changed one detached report.";
  const returnedDetached = observed.proposal.summary === proposal.summary;

  const forged = { ...observe(fixture), proposal: alteredProposal(proposal) };
  const copied = await finishReport({ input, packet, observed: forged });
  await history.point(head, "pinned");
  const stale = await finishReport({
    input,
    packet,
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
    assert.deepEqual(result.result, proposal);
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
    verdict: "No blocking findings",
    summary: "Replaced the parsed proposal.",
  };
}

function toOutcome(report: ReviewDisposition) {
  return report.kind === "review"
    ? {
        kind: report.kind,
        verdict: report.result.verdict,
        summary: report.result.summary,
        inputSha256: report.result.inputSha256,
      }
    : {
        kind: report.kind,
        reason: report.reason,
        freshness: "freshness" in report ? report.freshness.kind : undefined,
      };
}

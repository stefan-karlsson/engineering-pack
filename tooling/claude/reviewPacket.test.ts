import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { test } from "node:test";
import { parseCommitId } from "../selection/CommitId.ts";
import type { ReviewInput, ReviewRoute } from "./prepareReview.ts";
import {
  maxArgumentBytes,
  serializeReview,
  toAgentInput,
  toReviewPrompt,
} from "./reviewPacket.ts";
import { finishReport, verifyObservedResult } from "./reviewReport.ts";
import { toProofSettings } from "./reviewSettings.ts";

function inputFor(route: ReviewRoute, requirement: string): ReviewInput {
  const base = parseCommitId("a".repeat(40));
  const head = parseCommitId("b".repeat(40));
  assert.ok(base && head);

  return {
    repository: { gitDirectory: "/fake/.git", device: "1", inode: "2" },
    change: {
      kind: "selected",
      comparison: { base, head },
      baseSource: "explicit",
      baseRelation: "ancestor",
      revisions: [],
      changedFiles: [],
      excludedLocalWork: { kind: "not-inspected" },
    },
    requirements: [requirement],
    sourceSelection: {
      requirements: { source: "Offline fixture", revision: "1" },
      repository: [],
    },
    policySha256: "d".repeat(64),
    checks: [],
    packVersion: "0.0.0",
    packDigest: "c".repeat(64),
    runtimeVersion: "offline fixture",
    settings: toProofSettings({
      route,
      hasSessionLimit: route === "explicit",
      allowsParentAgent: false,
    }),
    files: [],
    repositoryContext: [],
    supportingEvidence: { status: "unselected", entries: [], gaps: [] },
  };
}

for (const route of ["explicit", "direct", "delegated"] as const) {
  test(`${route} checks the UTF-8 bytes of the exact serialized argument`, () => {
    const sample = 'é🙂"\\\u0000\n';
    const input = inputFor(route, sample);
    const small = serializeReview(input);
    assert.equal(small.kind, "packet");
    const argument =
      route === "delegated"
        ? JSON.stringify(toAgentInput(small.packet.text))
        : toReviewPrompt(route, small.packet.text);
    assert.deepEqual(JSON.parse(small.packet.text), input);
    assert.equal(small.packet.argumentBytes, Buffer.byteLength(argument) + 1);
    assert.ok(small.packet.argumentBytes > argument.length + 1);
    assert.ok(argument.includes("\\"));

    const overhead = small.packet.argumentBytes;
    const atLimit = serializeReview(
      inputFor(route, sample + "x".repeat(maxArgumentBytes - overhead)),
    );
    assert.equal(atLimit.kind, "packet");
    assert.equal(atLimit.packet.argumentBytes, maxArgumentBytes);
    const overLimit = serializeReview(
      inputFor(route, sample + "x".repeat(maxArgumentBytes - overhead + 1)),
    );
    assert.equal(overLimit.kind, "blocked");
    assert.match(overLimit.reason, /Select a smaller committed range/);
    const escaped = serializeReview(inputFor(route, sample.repeat(12_000)));
    assert.equal(escaped.kind, "blocked");
  });
}

test("a valid proposal still needs a registered preparation", async () => {
  const input = inputFor("delegated", "Approved requirement");
  const encoded = serializeReview(input);
  assert.equal(encoded.kind, "packet");
  const { packet } = encoded;
  const proposal = {
    inputSha256: packet.sha256,
    isReviewComplete: true,
    findings: [],
    summary: "Observed report text.",
  };
  const observed = verifyObservedResult(JSON.stringify(proposal), packet);
  assert.equal(observed.kind, "verified");
  const result = await finishReport({
    input,
    packet,
    observed,
    readCurrent: () =>
      Promise.resolve({ context: input, checkPlan: input.checks, checks: [] }),
  });
  assert.equal(result.kind, "withheld");
  assert.match(result.reason, /registered review preparation/);
  assert.ok(!JSON.stringify(result).includes(proposal.summary));

  const mismatch = verifyObservedResult(
    JSON.stringify({ ...proposal, inputSha256: "f".repeat(64) }),
    packet,
  );
  const malformed = verifyObservedResult(
    JSON.stringify({
      inputSha256: packet.sha256,
      verdict: "No blocking findings",
    }),
    packet,
  );
  assert.equal(mismatch.kind, "rejected");
  assert.equal(malformed.kind, "rejected");
});

const original = inputFor("delegated", "Approved requirement");
const serialized = serializeReview(original);
assert.equal(serialized.kind, "packet");
const originalPacket = serialized.packet;
const validProposal = {
  inputSha256: originalPacket.sha256,
  isReviewComplete: true,
  findings: [],
  summary: "Observed report text.",
};
const verified = verifyObservedResult(
  JSON.stringify(validProposal),
  originalPacket,
);
assert.equal(verified.kind, "verified");

const mismatches = {
  "a swapped repository and comparison": {
    input: {
      ...original,
      repository: { gitDirectory: "/other/.git", device: "1", inode: "3" },
      change: {
        ...original.change,
        comparison: {
          base: original.change.comparison.head,
          head: original.change.comparison.base,
        },
      },
    },
    packet: originalPacket,
    reason: /serialized review input/,
  },
  "changed requirements": {
    input: { ...original, requirements: ["Different requirement"] },
    packet: originalPacket,
    reason: /serialized review input/,
  },
  "changed settings": {
    input: {
      ...original,
      settings: { ...original.settings, hasSessionLimit: true },
    },
    packet: originalPacket,
    reason: /serialized review input/,
  },
  "altered packet text with the original digest": {
    input: original,
    packet: {
      ...originalPacket,
      text: originalPacket.text.replace(
        "Approved requirement",
        "Different requirement",
      ),
    },
    reason: /serialized review input/,
  },
  "a digest other than the recomputed digest": {
    input: original,
    packet: { ...originalPacket, sha256: "f".repeat(64) },
    reason: /registered review preparation/,
  },
};

for (const [description, { input, packet, reason }] of Object.entries(
  mismatches,
)) {
  test(`a report withholds clearance for ${description}`, async () => {
    const result = await finishReport({
      input,
      packet,
      observed: verified,
      readCurrent: () =>
        Promise.resolve({
          context: input,
          checkPlan: input.checks,
          checks: [],
        }),
    });

    assert.equal(result.kind, "withheld");
    assert.match(result.reason, reason);
    assert.ok(!Object.hasOwn(result, "repository"));
    assert.ok(!JSON.stringify(result).includes(validProposal.summary));
  });
}

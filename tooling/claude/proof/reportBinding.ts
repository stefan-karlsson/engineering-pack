import assert from "node:assert/strict";
import { createHistory } from "../../selection/testing/history/createHistory.ts";
import { type PrepareReviewInput, prepareReview } from "../prepareReview.ts";
import { serializeReview } from "../reviewPacket.ts";
import { finishReport, verifyObservedResult } from "../reviewReport.ts";
import { log } from "./endpoint.ts";
import type { ApprovedAssets } from "./verifyAssets.ts";

export async function verifyReportBinding(
  assets: ApprovedAssets,
): Promise<void> {
  assert.equal(process.env.ALLOW_FIXTURE_COMMITS, "yes");
  await using history = await createHistory({ kind: "commit", format: "sha1" });
  delete process.env.ALLOW_FIXTURE_COMMITS;
  const cleanRef = "refs/heads/binding-clean";
  await history.point(cleanRef, "split");
  const options = {
    folder: history.folder,
    packVersion: assets.packVersion,
    packDigest: assets.packDigest,
    runtimeVersion: "report binding fixture",
    route: "delegated",
    hasSessionLimit: false,
  } satisfies Omit<PrepareReviewInput, "request" | "requirements">;
  const clean = await prepareReview({
    ...options,
    request: { kind: "range", base: history.ids.first, head: cleanRef },
    requirements: ["Keep newest-first ordering when adding clip titles."],
  });
  const defective = await prepareReview({
    ...options,
    request: {
      kind: "range",
      base: history.ids.split,
      head: history.ids.query,
    },
    requirements: ["Pinned clips may be included only if they are not muted."],
  });
  assert.equal(clean.kind, "prepared");
  assert.equal(defective.kind, "prepared");
  const serialized = serializeReview(clean.input);
  assert.equal(serialized.kind, "packet");
  const { packet } = serialized;
  const proposal = {
    inputSha256: packet.sha256,
    verdict: "No blocking findings",
    summary: "The query still orders clips newest first when returning titles.",
  };
  const observed = verifyObservedResult(JSON.stringify(proposal), packet);
  assert.equal(observed.kind, "verified");
  const matching = {
    input: clean.input,
    packet,
    observed,
    freshness: await clean.finish(),
  };
  const valid = await finishReport(matching);
  assert.equal(valid.kind, "review");
  assert.deepEqual(valid.result, proposal);

  const unrelatedCurrent = await defective.finish();
  assert.equal(unrelatedCurrent.kind, "current");
  const wrongInput = {
    ...matching,
    input: defective.input,
    freshness: unrelatedCurrent,
  };
  const swapped = await finishReport(wrongInput);
  log("binding-regression", {
    case: "clean proposal against defective input",
    suppliedFreshness: unrelatedCurrent.kind,
    packetComparison: clean.input.change.comparison,
    reportInputComparison: defective.input.change.comparison,
    kind: swapped.kind,
    hasVerdict: Object.hasOwn(swapped, "result"),
  });

  await history.point(cleanRef, "pinned");
  assert.equal((await clean.finish()).kind, "stale");
  const unrelatedAfterMove = await defective.finish();
  assert.equal(unrelatedAfterMove.kind, "current");
  const wrongFreshness = { ...matching, freshness: unrelatedAfterMove };
  const moved = await finishReport(wrongFreshness);
  log("binding-regression", {
    case: "moved comparison with unrelated current freshness",
    suppliedFreshness: unrelatedAfterMove.kind,
    packetComparison: clean.input.change.comparison,
    freshness: "freshness" in moved ? moved.freshness.kind : undefined,
    kind: moved.kind,
    hasVerdict: Object.hasOwn(moved, "result"),
  });

  assert.equal(swapped.kind, "withheld");
  assert.match(swapped.reason, /serialized review input/);
  assert.ok(!Object.hasOwn(swapped, "result"));
  assert.equal(moved.kind, "withheld");
  assert.ok("freshness" in moved && moved.freshness.kind === "stale");
  assert.ok(!Object.hasOwn(moved, "result"));
}

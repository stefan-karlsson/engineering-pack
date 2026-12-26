import assert from "node:assert/strict";
import { rename } from "node:fs/promises";
import { createHistory } from "../../selection/testing/history/createHistory.ts";
import { prepareReview } from "../prepareReview.ts";
import { serializeReview } from "../reviewPacket.ts";
import { finishReport, verifyObservedResult } from "../reviewReport.ts";
import { log } from "./endpoint.ts";
import { toProofContext } from "./proofContext.ts";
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
    assets,
    runtimeVersion: "report binding fixture",
    route: "delegated",
    hasSessionLimit: false,
  } as const;
  const defective = await prepareReview({
    folder: history.folder,
    checks: [],
    request: {
      kind: "range",
      base: history.ids.split,
      head: history.ids.query,
    },
    context: toProofContext({
      ...options,
      requirements: [
        "Pinned clips may be included only if they are not muted.",
      ],
    }),
  });
  assert.equal(defective.kind, "prepared");
  const widerContext = {
    ...toProofContext({
      ...options,
      requirements: ["Keep newest-first ordering when adding clip titles."],
    }),
    change: defective.input.change,
    repository: { ...defective.input.repository, inode: "different fixture" },
    files: defective.input.files,
  };
  const clean = await prepareReview({
    folder: history.folder,
    checks: [],
    request: { kind: "range", base: history.ids.first, head: cleanRef },
    context: widerContext,
  });
  assert.equal(clean.kind, "prepared");
  assert.notDeepEqual(
    clean.input.change.comparison,
    defective.input.change.comparison,
  );
  assert.deepEqual(clean.input.repository, defective.input.repository);
  assert.equal(clean.input.files.at(0)?.path, "src/feed.sql");
  const serialized = serializeReview(clean.input);
  assert.equal(serialized.kind, "packet");
  const { packet } = serialized;
  const proposal = {
    inputSha256: packet.sha256,
    isReviewComplete: true,
    findings: [],
    summary: "The query still orders clips newest first when returning titles.",
  };
  const observed = verifyObservedResult(JSON.stringify(proposal), packet);
  assert.equal(observed.kind, "verified");
  const matching = {
    input: clean.input,
    packet,
    observed,
    freshness: await clean.finish(),
    readCurrent: () =>
      Promise.resolve({
        context: clean.input,
        checkPlan: clean.input.checks,
        checks: [],
      }),
  };
  const valid = await finishReport(matching);
  assert.equal(valid.kind, "review");
  assert.equal(valid.result.verdict, "No blocking findings");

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

  const hidden = `${history.gitFolder}-unavailable`;
  await rename(history.gitFolder, hidden);
  try {
    const unavailable = await finishReport(matching);
    assert.equal(unavailable.kind, "withheld");
    assert.ok("comparison" in unavailable && "evidence" in unavailable);
    assert.deepEqual(unavailable.comparison, clean.input.change.comparison);
    assert.equal(unavailable.evidence?.applicability, "unverified");
    assert.match(unavailable.reason, /Restore access/);
    log("repository-recheck-unavailable", unavailable);
  } finally {
    await rename(hidden, history.gitFolder);
  }
}

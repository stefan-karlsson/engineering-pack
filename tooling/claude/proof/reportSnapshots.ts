import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createHistory } from "../../selection/testing/history/createHistory.ts";
import { prepareReview } from "../prepareReview.ts";
import { serializeReview } from "../reviewPacket.ts";
import { finishReport, verifyObservedResult } from "../reviewReport.ts";
import { log } from "./endpoint.ts";
import { toProofContext } from "./proofContext.ts";
import type { ApprovedAssets } from "./verifyAssets.ts";

export async function verifyReportSnapshots(
  assets: ApprovedAssets,
): Promise<void> {
  assert.equal(process.env.ALLOW_FIXTURE_COMMITS, "yes");
  await using history = await createHistory({ kind: "commit", format: "sha1" });
  delete process.env.ALLOW_FIXTURE_COMMITS;
  const head = "refs/heads/snapshot-head";
  const target = "refs/heads/snapshot-target";
  await history.point(head, "query");
  await history.point(target, "split");
  await writeFile(
    join(history.folder, "draft.md"),
    "Uncommitted fixture text.\n",
  );
  const preparation = await prepareReview({
    folder: history.folder,
    request: {
      kind: "branch",
      head,
      target,
      isLimitedToCommits: true,
      observedLocalWork: { staged: [], unstaged: [], untracked: ["draft.md"] },
    },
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
  });
  assert.equal(preparation.kind, "prepared");
  const { input } = preparation;
  const encoded = serializeReview(input);
  assert.equal(encoded.kind, "packet");
  const { packet } = encoded;
  const observed = verifyObservedResult(
    JSON.stringify({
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
      summary: "Require the mute exclusion in the query.",
    }),
    packet,
  );
  assert.equal(observed.kind, "verified");
  const args = {
    input,
    packet,
    observed,
    readCurrent: () =>
      Promise.resolve({ context: input, checkPlan: input.checks, checks: [] }),
  };
  const review = await finishReport(args);
  const repeatedReview = await finishReport(args);
  assert.equal(review.kind, "review");
  assert.equal(review.result.verdict, "Changes requested");
  assert.deepEqual(repeatedReview, review);
  const reviewJson = JSON.stringify(review);
  const copiedInput = await finishReport({
    ...args,
    input: structuredClone(input),
  });
  assert.equal(copiedInput.kind, "withheld");
  assert.match(copiedInput.reason, /registered review preparation/);
  assert.ok(
    !Object.hasOwn(copiedInput, "repository") &&
      !Object.hasOwn(copiedInput, "result"),
  );

  await history.point(head, "pinned");
  const withheld = await finishReport(args);
  const repeatedWithheld = await finishReport(args);
  assert.ok(withheld.kind === "withheld" && "freshness" in withheld);
  assert.equal(withheld.freshness.kind, "stale");
  assert.ok(!Object.hasOwn(withheld, "result"));
  assert.deepEqual(repeatedWithheld, withheld);
  const withheldJson = JSON.stringify(withheld);

  const proposalJson = JSON.stringify(observed);
  assert.equal(
    Reflect.set(observed.proposal, "isReviewComplete", false),
    false,
  );
  assert.equal(
    Reflect.set(
      observed.proposal,
      "summary",
      "Different summary after completion.",
    ),
    false,
  );
  assert.equal(JSON.stringify(observed), proposalJson);
  // Preparation fields are readonly in TypeScript. Reflect.set exercises JavaScript writes.
  assert.ok(Reflect.set(input.repository, "gitDirectory", "/different/.git"));
  assert.ok(
    Reflect.set(input.change.comparison, "head", input.change.comparison.base),
  );
  assert.ok(
    Reflect.set(input.requirements, "0", "Different approved requirement."),
  );
  assert.ok(Reflect.set(input.settings, "hasSessionLimit", true));
  assert.ok(Reflect.set(input.settings.reviewerTools, "0", "Write"));
  const localWork = input.change.excludedLocalWork;
  assert.equal(localWork.kind, "observed");
  assert.ok(Reflect.set(localWork.localWork.untracked, "0", "different.md"));
  const sourceReviewStable = JSON.stringify(review) === reviewJson;
  const sourceWithheldStable = JSON.stringify(withheld) === withheldJson;
  const inputJson = JSON.stringify(input);
  const observedJson = JSON.stringify(observed);

  // Modify the first reports and compare the other reports and original inputs.
  review.result.verdict = "Inconclusive";
  assert.ok(Reflect.set(review.coverage.committedFiles, "0", "other.sql"));
  assert.ok(Reflect.set(review.limitations, "0", "Changed one limitation."));
  assert.ok(
    Reflect.set(review.requirements, "0", "Changed one report requirement."),
  );
  assert.ok(Reflect.set(withheld.settings.reviewerTools, "0", "Edit"));
  const [reason] = withheld.freshness.reasons;
  assert.ok(reason && Reflect.set(reason, "ref", "refs/heads/another"));
  const stability = {
    sourceReviewStable,
    sourceWithheldStable,
    repeatedReviewStable: JSON.stringify(repeatedReview) === reviewJson,
    repeatedWithheldStable: JSON.stringify(repeatedWithheld) === withheldJson,
    inputStable: JSON.stringify(input) === inputJson,
    proposalStable: JSON.stringify(observed) === observedJson,
  };
  log("snapshot-regression", stability);
  for (const [part, isStable] of Object.entries(stability)) {
    assert.ok(isStable, part);
  }

  const unbound = await finishReport(args);
  assert.equal(unbound.kind, "withheld");
  assert.match(unbound.reason, /serialized review input/);
  assert.ok(
    !Object.hasOwn(unbound, "repository") && !Object.hasOwn(unbound, "result"),
  );
  log("snapshot-binding", { kind: unbound.kind, reason: unbound.reason });
}

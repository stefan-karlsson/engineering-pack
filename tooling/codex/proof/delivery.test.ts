import assert from "node:assert/strict";
import { rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { mock, test } from "node:test";
import { clipFeed } from "../../selection/testing/history/clipFeed.ts";
import { createHistory } from "../../selection/testing/history/createHistory.ts";
import {
  type Approval,
  prepareInput,
  readPreparation,
} from "../reviewInput.ts";
import { recordCurrentDelivery } from "./delivery.ts";

const policyPath = "README.md";
const branch = "refs/heads/pinned-clips";
const approval: Approval = {
  sourceSelection: {
    requirements: { source: "Offline fixture", revision: "1" },
    repository: [{ path: policyPath, kind: "standard" }],
  },
  requirements: ["Include pinned clips without exposing muted clips."],
  policySha256: "1".repeat(64),
  packVersion: "0.0.0",
  packDigest: "2".repeat(64),
  runtimeVersion: "offline fixture",
  checks: [],
};

type History = Awaited<ReturnType<typeof createHistory>>;

async function prepareDelivery(
  history: History,
  head: string = history.ids.pinned,
) {
  const input = await prepareInput(
    history.folder,
    { kind: "range", base: history.ids.split, head },
    approval,
  );
  assert.equal(input.kind, "prepared");
  const packet = readPreparation(input);
  assert.ok(packet);

  return { recheck: packet.recheck, recordSummary: mock.fn(async () => {}) };
}

test("unavailable pinned content stops delivery with its safe recheck reason", async () => {
  await using history = await createHistory({ kind: "commit", format: "sha1" });
  const delivery = await prepareDelivery(history);
  const blobId = history.git("rev-parse", `${history.ids.split}:${policyPath}`);
  const body = clipFeed.split.files[policyPath]?.text.trim();
  assert.ok(body);

  await unlink(
    join(history.gitFolder, "objects", blobId.slice(0, 2), blobId.slice(2)),
  );

  await assert.rejects(recordCurrentDelivery(delivery), (error) => {
    assert.ok(error instanceof Error);
    assert.equal(
      error.message,
      `Cannot read committed blob ${blobId} for "${policyPath}". Check the object database and restore unavailable objects from an approved copy.`,
    );
    assert.ok(!error.message.includes(body));
    return true;
  });
  assert.equal(delivery.recordSummary.mock.callCount(), 0);
});

test("unverified evidence without a reason stops delivery with an access check", async () => {
  await using history = await createHistory({ kind: "commit", format: "sha1" });
  const delivery = await prepareDelivery(history);

  await rename(history.gitFolder, join(history.outside, "unavailable.git"));

  await assert.rejects(recordCurrentDelivery(delivery), {
    message:
      "Delivery evidence could not be verified. Restore access to the trusted repository and recheck the selected range.",
  });
  assert.equal(delivery.recordSummary.mock.callCount(), 0);
});

test("a moved comparison stops delivery and asks for a new preparation", async () => {
  await using history = await createHistory({ kind: "commit", format: "sha1" });
  const delivery = await prepareDelivery(history, branch);

  await history.point(branch, "nextPinned");

  await assert.rejects(recordCurrentDelivery(delivery), {
    message:
      "The comparison changed during delivery. Prepare the trusted comparison again.",
  });
  assert.equal(delivery.recordSummary.mock.callCount(), 0);
});

test("an unchanged comparison records the delivery summary once", async () => {
  await using history = await createHistory({ kind: "commit", format: "sha1" });
  const delivery = await prepareDelivery(history);

  await recordCurrentDelivery(delivery);

  assert.equal(delivery.recordSummary.mock.callCount(), 1);
});

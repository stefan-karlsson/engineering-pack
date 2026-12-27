import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { readPackSource } from "../../files/readPackSource.ts";
import { createHistory } from "../../selection/testing/history/createHistory.ts";
import type { Approval } from "../reviewInput.ts";

export async function makeFixture() {
  const root = "/approved";
  const source = await readPackSource(root);
  if (source.kind !== "read") {
    throw new Error("Cannot read the approved pack source.");
  }
  const folder = "skills/review-change/";
  const assets = [
    { path: `${folder}LICENSE`, content: source.source.license },
    { path: `${folder}NOTICE`, content: source.source.notice },
    ...source.source.skillFiles.filter(({ path }) => path.startsWith(folder)),
  ]
    .map(({ path, content }) => ({ path: `codex/.agents/${path}`, content }))
    .toSorted((left, right) => left.path.localeCompare(right.path, "en"));
  const skill = assets.find(
    ({ path }) => path === `codex/.agents/${folder}SKILL.md`,
  );
  assert.ok(skill, "The approved review skill is missing.");
  const approval: Approval = {
    requirements: ["Include pinned clips without exposing muted clips."],
    sourceSelection: {
      requirements: { source: "Offline fixture", revision: "1" },
      repository: [],
    },
    policySha256: hash("sha256", "Fixture policy, inspection only."),
    packVersion: source.source.version,
    packDigest: hash("sha256", JSON.stringify(assets)),
    runtimeVersion: "codex-cli 0.174.0",
    checks: [
      { name: "muted clips remain hidden", isRequired: true, mustPass: true },
      { name: "pinned clips appear", isRequired: true },
      { name: "optional performance", isRequired: false },
    ],
  };
  if (process.env.ALLOW_FIXTURE_COMMITS !== "yes") {
    throw new Error("Use the approved disposable selector history.");
  }
  const history = await createHistory({ kind: "commit", format: "sha1" });
  delete process.env.ALLOW_FIXTURE_COMMITS;
  return { history, approval, assets, skill };
}

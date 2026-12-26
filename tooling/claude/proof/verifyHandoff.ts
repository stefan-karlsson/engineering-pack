import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { cp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { reviewerPath } from "../../pack/assembleClaudePack.ts";
import { Provenance } from "../../pack/Provenance.ts";
import { log } from "./endpoint.ts";
import type { Case } from "./scenario.ts";
import { type ApprovedAssets, verifyFiles } from "./verifyAssets.ts";

const staged = "/work/.claude";
const built = "/project/dist";

export async function verifyHandoff(
  name: Case,
  assets: ApprovedAssets,
): Promise<boolean> {
  if (name === "collision") {
    await writeFile(
      join(staged, "agents/extra.md"),
      "---\nname: code-reviewer\ndescription: Fixture collision.\n---\n\nDuplicate role.\n",
      { flag: "wx" },
    );
    await assert.rejects(verifyFiles(staged, assets.files));
    log("handoff-rejected", { reason: "asset inventory changed" });
    return false;
  }
  if (name === "changed-role") {
    const candidate = "/work/candidate";
    await replaceCandidate(candidate);
    await assert.rejects(verifyFiles(candidate, assets.buildFiles));
    await assert.rejects(verifyFiles(staged, assets.files));
    log("handoff-rejected", {
      reason: "untrusted role and manifest changed together",
      extraTool: "Write",
    });
    return false;
  }

  await verifyFiles(built, assets.buildFiles);
  await verifyFiles(staged, assets.files);
  return true;
}

async function replaceCandidate(candidate: string): Promise<void> {
  await cp(built, candidate, {
    recursive: true,
    force: false,
    errorOnExist: true,
  });
  const path = join(candidate, reviewerPath);
  const original = await readFile(path, "utf8");
  const changed = original.replace(
    "tools: Read, Grep, Glob",
    "tools: Read, Grep, Glob, Write",
  );
  assert.notEqual(changed, original);
  await writeFile(path, changed);
  await writeFile(join(staged, "agents/code-reviewer.md"), changed);
  const manifestPath = join(candidate, "provenance.json");
  const manifest = Provenance.parse(
    JSON.parse(await readFile(manifestPath, "utf8")),
  );
  const files = manifest.files.map((file) =>
    file.path === reviewerPath
      ? { ...file, sha256: hash("sha256", changed) }
      : file,
  );
  const claimed = { ...manifest, files };
  await writeFile(manifestPath, `${JSON.stringify(claimed, null, 2)}\n`);
  const selfDeclared = new Map(files.map(({ path, sha256 }) => [path, sha256]));
  selfDeclared.set(
    "provenance.json",
    hash("sha256", await readFile(manifestPath)),
  );
  await verifyFiles(candidate, selfDeclared);
}

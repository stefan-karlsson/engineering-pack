import { Buffer } from "node:buffer";
import { hash } from "node:crypto";
import { checkApmOwnership } from "./apmOwnership.ts";
import {
  Ownership,
  ownershipPath,
  readApprovedAssets,
} from "./approvedAssets.ts";
import { readOptional, replaceFile } from "./nativeFiles.ts";
import { checkOtherOwners, type OwnershipRoots } from "./ownershipConflicts.ts";
import { checkProjectDestinations } from "./projectBoundary.ts";

interface Distribution {
  readonly roots: OwnershipRoots;
  readonly approved: string;
  readonly pin: string;
  readonly action: "apply" | "verify";
  readonly adopt: boolean;
}

export async function distribute(input: Distribution) {
  const { roots, approved, pin, action, adopt } = input;
  const { project } = roots;
  const { files, record } = await readApprovedAssets(approved, pin);
  const managed = [...files.map(({ path }) => path), ownershipPath];
  await checkProjectDestinations(roots, managed);
  await checkOtherOwners(roots);
  await checkApmOwnership(project, managed);
  const oldBytes = await readOptional(project, ownershipPath);
  const old =
    oldBytes === undefined
      ? undefined
      : Ownership.parse(JSON.parse(oldBytes.toString("utf8")));
  const nextBytes = Buffer.from(`${JSON.stringify(record, null, 2)}\n`);
  const isSameRecord = oldBytes?.equals(nextBytes) ?? false;

  if (action === "verify" && !isSameRecord) {
    throw new Error("The project record differs from the approved build.");
  }
  if (old !== undefined && old.source !== record.source) {
    throw new Error("The project already has a different pack source.");
  }
  if (old?.version === record.version && !isSameRecord) {
    throw new Error(
      "This version already has a different approved inventory. Use a new version.",
    );
  }
  if (adopt && old !== undefined) {
    throw new Error(
      "Transfer applies only to native files without an ownership record.",
    );
  }

  const changes = [];
  for (const file of files) {
    const found = await readOptional(project, file.path);
    const previous = old?.files.find(({ path }) => path === file.path);
    if (
      previous !== undefined &&
      (found === undefined || hash("sha256", found) !== previous.sha256)
    ) {
      throw new Error(`Managed file is missing or edited: ${file.path}`);
    }
    if (
      previous === undefined &&
      found !== undefined &&
      (!adopt || !file.content.equals(found))
    ) {
      throw new Error(
        `Unowned file: ${file.path}. Move it aside or explicitly adopt an exact approved copy.`,
      );
    }
    if (found === undefined || !file.content.equals(found)) {
      changes.push(file);
    }
  }

  if (action === "verify") {
    if (changes.length > 0) {
      throw new Error("The project files differ from the approved build.");
    }
    return { record, changed: false };
  }

  for (const { path, content } of changes) {
    await replaceFile(project, path, content);
  }
  if (!isSameRecord) {
    await replaceFile(project, ownershipPath, nextBytes);
  }
  return { record, changed: changes.length > 0 || !isSameRecord };
}

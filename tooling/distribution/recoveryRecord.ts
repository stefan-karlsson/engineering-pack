import { Buffer } from "node:buffer";
import { hash } from "node:crypto";
import { lstat, realpath } from "node:fs/promises";
import { z } from "zod";
import { nativePaths, Ownership, ownershipPath } from "./approvedAssets.ts";
import { readOptional } from "./nativeFiles.ts";

const FileImage = z.strictObject({
  bytes: z.base64(),
  mode: z.number().int().min(0).max(0o777),
});
export type FileImage = z.infer<typeof FileImage>;

const ManagedFile = z.strictObject({
  path: z.string(),
  image: FileImage.nullable(),
});
export type ManagedFile = z.infer<typeof ManagedFile>;

export const managedPaths = [...nativePaths, ownershipPath];
export const recoveryPath = "engineering-pack.recovery.json";
const CheckoutIdentity = z.strictObject({
  path: z.string(),
  device: z.string(),
  inode: z.string(),
});

export const RecoveryRecord = z
  .strictObject({
    format: z.literal(2),
    checkout: CheckoutIdentity,
    operation: z.enum(["apply", "remove"]),
    approved: Ownership,
    before: z.array(ManagedFile),
    adopt: z.boolean(),
    newFileMode: z.number().int().min(0).max(0o644),
  })
  .refine(
    ({ before }) =>
      before.length === managedPaths.length &&
      before.every(({ path }, position) => path === managedPaths[position]),
    "Expected the exact managed paths, with the ownership record last.",
  );
export type RecoveryRecord = z.infer<typeof RecoveryRecord>;

export function readOwnership(files: readonly ManagedFile[]) {
  const image = files.find(({ path }) => path === ownershipPath)?.image;
  if (image == null) {
    return undefined;
  }
  const bytes = Buffer.from(image.bytes, "base64");
  const ownership = Ownership.parse(JSON.parse(bytes.toString("utf8")));
  if (!bytes.equals(encodeRecord(ownership))) {
    throw new Error(
      `The ownership record was edited: ${ownershipPath}. Save it and restore the reviewed record.`,
    );
  }
  return ownership;
}

export function checkOwnedFiles(
  files: readonly ManagedFile[],
  ownership: Ownership,
) {
  for (const { path, sha256 } of ownership.files) {
    const image = files.find((file) => file.path === path)?.image;
    if (
      image == null ||
      hash("sha256", Buffer.from(image.bytes, "base64")) !== sha256
    ) {
      throw new Error(
        `Managed file is missing or edited: ${path}. Save your changes outside skill discovery, then restore the reviewed file.`,
      );
    }
  }
}

export function encodeRecord(record: Ownership | RecoveryRecord) {
  return Buffer.from(`${JSON.stringify(record, null, 2)}\n`);
}

export function toFileImage(content: Buffer, mode: number): FileImage {
  return { bytes: content.toString("base64"), mode };
}

export function isSameImage(left: FileImage | null, right: FileImage | null) {
  return left?.bytes === right?.bytes && left?.mode === right?.mode;
}

export async function readRecovery(project: string) {
  const bytes = await readOptional(project, recoveryPath);
  if (bytes === undefined) {
    return undefined;
  }
  const record = parseRecovery(bytes);
  const { path, device, inode } = await readCheckoutIdentity(project);
  if (
    record.checkout.path !== path ||
    record.checkout.device !== device ||
    record.checkout.inode !== inode
  ) {
    throw new Error(
      `Recovery record belongs to a different checkout: ${recoveryPath}. Recover in the original checkout, or save the record outside this checkout and inspect its Git state before proceeding.`,
    );
  }
  return record;
}

export async function readCheckoutIdentity(project: string) {
  const path = await realpath(project);
  const { dev, ino } = await lstat(path, { bigint: true });
  return { path, device: dev.toString(), inode: ino.toString() };
}

function parseRecovery(bytes: Buffer) {
  try {
    const record = RecoveryRecord.parse(JSON.parse(bytes.toString("utf8")));
    if (bytes.equals(encodeRecord(record))) {
      return record;
    }
  } catch {
    // Invalid records need manual inspection before any managed path changes.
  }
  throw new Error(
    `Invalid recovery record: ${recoveryPath}. Save a copy and reconcile the managed paths with the last reviewed Git state before clearing it.`,
  );
}

export function recoveryMessage(record: RecoveryRecord) {
  const { operation, approved } = record;
  const before = readOwnership(record.before);
  const version = before?.version ?? "none";
  return `Recovery required for ${operation} of ${approved.version}. Previous recorded version: ${version}. With clients closed, run retry or rollback using the original approved build and pin ${approved.provenance}. Client loading is unverified.`;
}

export function recordsMatch(left: Ownership, right: Ownership) {
  return encodeRecord(left).equals(encodeRecord(right));
}

import { umask } from "node:process";
import { checkApmOwnership } from "./apmOwnership.ts";
import { readApprovedAssets } from "./approvedAssets.ts";
import { checkOtherOwners, type OwnershipRoots } from "./ownershipConflicts.ts";
import { planFiles, requireApprovedOwnership } from "./planFiles.ts";
import { checkProjectDestinations } from "./projectBoundary.ts";
import { readManagedFiles, restoreFiles } from "./recoverFiles.ts";
import {
  checkOwnedFiles,
  isSameImage,
  managedPaths,
  RecoveryRecord,
  readCheckoutIdentity,
  readOwnership,
  readRecovery,
  recordsMatch,
  recoveryMessage,
  recoveryPath,
} from "./recoveryRecord.ts";

interface Distribution {
  readonly roots: OwnershipRoots;
  readonly approved: string;
  readonly pin: string;
  readonly action: "apply" | "verify" | "remove";
  readonly adopt: boolean;
}

interface RecoverInput {
  readonly roots: OwnershipRoots;
  readonly approved: string;
  readonly pin: string;
  readonly direction: "retry" | "rollback";
}

export async function distribute(input: Distribution) {
  const { roots, approved, pin, action, adopt } = input;
  const { project } = roots;
  await checkDestinations(roots);
  await requireStableDraft(project);
  await checkOwners(roots);

  const assets = await readApprovedAssets(approved, pin);
  const before = await readManagedFiles(project);
  const record = assets.record;
  if (action === "verify") {
    const installed = requireApprovedOwnership(before, record);
    checkOwnedFiles(before, installed);
    await requireStableDraft(project);
    return { record, changed: false };
  }

  if (action === "remove" && before.every(({ image }) => image === null)) {
    await requireStableDraft(project);
    return { record, changed: false };
  }

  const recovery = RecoveryRecord.parse({
    format: 2,
    checkout: await readCheckoutIdentity(project),
    operation: action,
    approved: record,
    before,
    adopt,
    newFileMode: 0o644 & ~umask(),
  });
  const after = planFiles(recovery, assets);
  if (
    after.every((file, index) => {
      const previous = before[index];
      return previous !== undefined && isSameImage(file.image, previous.image);
    })
  ) {
    return { record, changed: false };
  }

  await restoreFiles({
    project,
    record: recovery,
    phase: "start",
    permitted: before,
    wanted: after,
  });
  return { record, changed: true };
}

export async function recover(input: RecoverInput) {
  const { roots, approved, pin, direction } = input;
  const { project } = roots;
  await checkDestinations(roots);
  const pending = await readRecovery(project);
  if (pending === undefined) {
    throw new Error(
      "There is no interrupted operation. Run status to check the project.",
    );
  }
  await checkOwners(roots);

  const assets = await readApprovedAssets(approved, pin);
  if (!recordsMatch(pending.approved, assets.record)) {
    throw new Error(recoveryMessage(pending));
  }
  const { before } = pending;
  const after = planFiles(pending, assets);
  const isRetry = direction === "retry";
  await restoreFiles({
    project,
    record: pending,
    phase: "resume",
    permitted: isRetry ? before : after,
    wanted: isRetry ? after : before,
  });
  return readOwnership(isRetry ? after : before);
}

export async function readDistributionStatus(roots: OwnershipRoots) {
  const { project } = roots;
  await checkDestinations(roots);
  await requireStableDraft(project);
  await checkOwners(roots);

  const files = await readManagedFiles(project);
  await requireStableDraft(project);
  const record = readOwnership(files);
  if (record !== undefined) {
    checkOwnedFiles(files, record);
    return record;
  }
  const unowned = files.find(({ image }) => image !== null);
  if (unowned !== undefined) {
    throw new Error(
      `Unowned file: ${unowned.path}. Review the native files and transfer or move them aside.`,
    );
  }
  return undefined;
}

async function checkDestinations(roots: OwnershipRoots) {
  await checkProjectDestinations(roots, [...managedPaths, recoveryPath]);
}

async function checkOwners(roots: OwnershipRoots) {
  await checkOtherOwners(roots);
  await checkApmOwnership(roots.project, [...managedPaths, recoveryPath]);
}

async function requireStableDraft(project: string) {
  const pending = await readRecovery(project);
  if (pending !== undefined) {
    throw new Error(recoveryMessage(pending));
  }
}

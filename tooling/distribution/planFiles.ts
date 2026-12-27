import {
  type Ownership,
  ownershipPath,
  type readApprovedAssets,
} from "./approvedAssets.ts";
import {
  checkOwnedFiles,
  encodeRecord,
  type ManagedFile,
  type RecoveryRecord,
  readOwnership,
  recordsMatch,
  toFileImage,
} from "./recoveryRecord.ts";

type ApprovedAssets = Awaited<ReturnType<typeof readApprovedAssets>>;

export function planFiles(record: RecoveryRecord, assets: ApprovedAssets) {
  const { before, operation, newFileMode, adopt } = record;
  if (operation === "remove") {
    const installed = requireApprovedOwnership(before, assets.record);
    checkOwnedFiles(before, installed);
    return before.map(({ path }) => ({ path, image: null }));
  }
  checkUpdate(before, assets, adopt);
  return before.map(({ path, image }) => {
    const content =
      path === ownershipPath
        ? encodeRecord(assets.record)
        : assets.files.find((file) => file.path === path)?.content;
    if (content === undefined) {
      throw new Error(`Missing approved file: ${path}`);
    }
    if (image === null && (newFileMode & 0o600) !== 0o600) {
      throw new Error(
        "Set a umask that allows the owner to read and write new pack files before applying.",
      );
    }
    return { path, image: toFileImage(content, image?.mode ?? newFileMode) };
  });
}

function checkUpdate(
  before: readonly ManagedFile[],
  assets: ApprovedAssets,
  adopt: boolean,
) {
  const { record, files } = assets;
  const previous = readOwnership(before);
  if (previous !== undefined) {
    checkOwnedFiles(before, previous);
    if (previous.source !== record.source) {
      throw new Error(
        "The project already has a different pack source. Review the current ownership before transferring.",
      );
    }
    if (
      previous.version === record.version &&
      !recordsMatch(previous, record)
    ) {
      throw new Error(
        "This version already has a different approved inventory. Use a new version.",
      );
    }
    if (adopt) {
      throw new Error(
        "Transfer applies only to native files without an ownership record.",
      );
    }
    return;
  }
  for (const { path, content } of files) {
    const found = before.find((file) => file.path === path)?.image;
    if (
      found != null &&
      (!adopt || found.bytes !== content.toString("base64"))
    ) {
      throw new Error(
        `Unowned file: ${path}. Move it aside or explicitly adopt an exact approved copy.`,
      );
    }
  }
}

export function requireApprovedOwnership(
  files: readonly ManagedFile[],
  approved: Ownership,
) {
  const installed = readOwnership(files);
  if (installed === undefined || !recordsMatch(installed, approved)) {
    throw new Error(
      "The project record differs from the approved build. Supply the pin for the installed version or resolve unowned paths before trying again.",
    );
  }
  return installed;
}

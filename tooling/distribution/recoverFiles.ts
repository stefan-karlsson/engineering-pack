import { Buffer } from "node:buffer";
import { constants } from "node:fs";
import { access, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  findFilePermissions,
  findPath,
  readOptional,
  replaceFile,
} from "./nativeFiles.ts";
import {
  encodeRecord,
  type FileImage,
  isSameImage,
  type ManagedFile,
  managedPaths,
  type RecoveryRecord,
  recoveryPath,
  toFileImage,
} from "./recoveryRecord.ts";

export async function readManagedFiles(project: string) {
  return Promise.all(
    managedPaths.map(async (path) => ({
      path,
      image: await readImage(project, path),
    })),
  );
}

async function preflightWrites(project: string, paths: readonly string[]) {
  for (const path of paths) {
    let folder = dirname(path);
    while (folder !== "." && (await findPath(project, folder)) === undefined) {
      folder = dirname(folder);
    }
    const parent = join(project, folder);
    try {
      await access(parent, constants.W_OK | constants.X_OK);
    } catch (error) {
      throw new Error(
        `Cannot change ${path}. Check write and search permissions on ${parent} before trying again.`,
        { cause: error },
      );
    }
  }
}

async function saveRecoveryRecord(project: string, record: RecoveryRecord) {
  await replaceFile({
    root: project,
    path: recoveryPath,
    content: encodeRecord(record),
    mode: 0o600,
    isNew: true,
    check: async () => {
      if ((await findPath(project, recoveryPath)) !== undefined) {
        throw new Error(
          `Another operation has started. Inspect ${recoveryPath}.`,
        );
      }
    },
  });
}

interface RestoreFilesInput {
  readonly project: string;
  readonly record: RecoveryRecord;
  readonly phase: "start" | "resume";
  readonly permitted: readonly ManagedFile[];
  readonly wanted: readonly ManagedFile[];
}

export async function restoreFiles(input: RestoreFilesInput) {
  const { project, record, phase, permitted, wanted } = input;
  const observed = await readManagedFiles(project);
  const checkJournal = async () => {
    await findFilePermissions(project, recoveryPath);
    const current = await readOptional(project, recoveryPath);
    if (!current?.equals(encodeRecord(record))) {
      throw new Error(
        `Recovery record changed: ${recoveryPath}. Keep a copy and review the draft before continuing.`,
      );
    }
  };

  if (phase === "resume") {
    await checkJournal();
  }
  const changes = [];
  for (const [index, file] of observed.entries()) {
    const before = permitted[index];
    const after = wanted[index];
    if (before?.path !== file.path || after?.path !== file.path) {
      throw new Error(`The recovery plan omitted ${file.path}.`);
    }
    const isBefore = isSameImage(file.image, before.image);
    const isAfter = isSameImage(file.image, after.image);
    if (!isBefore && (phase === "start" || !isAfter)) {
      throw changedFile(file.path);
    }
    if (!isAfter) {
      changes.push({ wanted: after, previous: file.image });
    }
  }
  await preflightWrites(project, [
    ...changes.map(({ wanted }) => wanted.path),
    recoveryPath,
  ]);
  if (phase === "start") {
    await saveRecoveryRecord(project, record);
  }
  for (const change of changes) {
    await writeImage(project, change.wanted, change.previous, checkJournal);
  }

  const final = await readManagedFiles(project);
  for (const file of final) {
    const expected = wanted.find(({ path }) => path === file.path);
    if (!expected || !isSameImage(file.image, expected.image)) {
      throw changedFile(file.path);
    }
  }
  await checkJournal();
  await unlink(join(project, recoveryPath));
}

async function readImage(project: string, path: string) {
  const content = await readOptional(project, path);
  const mode = await findFilePermissions(project, path);
  if (content === undefined && mode === undefined) {
    return null;
  }
  if (content === undefined || mode === undefined) {
    throw changedFile(path);
  }
  return toFileImage(content, mode);
}

async function writeImage(
  project: string,
  file: ManagedFile,
  previous: FileImage | null,
  checkJournal: () => Promise<void>,
) {
  const { path, image } = file;
  const check = async () => {
    await checkJournal();
    if (!isSameImage(await readImage(project, path), previous)) {
      throw changedFile(path);
    }
  };
  if (image === null) {
    await check();
    await unlink(join(project, path));
    return;
  }
  await replaceFile({
    root: project,
    path,
    content: Buffer.from(image.bytes, "base64"),
    mode: image.mode,
    isNew: previous === null,
    check,
  });
}

function changedFile(path: string) {
  return new Error(
    `File changed during recovery: ${path}. Save the change outside skill discovery and restore its bytes and permissions to either recorded version before retrying or rolling back.`,
  );
}

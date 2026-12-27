import { randomUUID } from "node:crypto";
import { type BigIntStats, constants } from "node:fs";
import { link, lstat, mkdir, open, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { findKind } from "../files/readTextFile.ts";

export async function findPath(root: string, path: string) {
  const parts = path.split("/");
  let current = root;
  for (const [index, part] of parts.entries()) {
    current = join(current, part);
    const kind = await findKind(current);
    if (kind === "missing") {
      return undefined;
    }
    if (kind === "link" || (index < parts.length - 1 && kind !== "folder")) {
      throw new Error(`Unsafe path: ${current}`);
    }
    if (index === parts.length - 1) {
      return kind;
    }
  }
  return undefined;
}

export async function readOptional(root: string, path: string) {
  const kind = await findPath(root, path);
  if (kind === undefined) {
    return undefined;
  }
  if (kind !== "file") {
    throw new Error(`Expected a regular file: ${join(root, path)}`);
  }
  const file = await open(
    join(root, path),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    if (!(await file.stat()).isFile()) {
      throw new Error(`Expected a regular file: ${join(root, path)}`);
    }
    return await file.readFile();
  } finally {
    await file.close();
  }
}

export async function readRequired(root: string, path: string) {
  const content = await readOptional(root, path);
  if (content === undefined) {
    throw new Error(`Missing file: ${join(root, path)}`);
  }
  return content;
}

export async function findFilePermissions(root: string, path: string) {
  const kind = await findPath(root, path);
  if (kind === undefined) {
    return undefined;
  }
  if (kind !== "file") {
    throw new Error(`Expected a regular file: ${join(root, path)}`);
  }

  const { mode, nlink } = await lstat(join(root, path));
  if (nlink !== 1) {
    throw new Error(
      `Multiple hard links to ${path}. Identify the other names by device and inode. Preserve separate copies if needed, then unlink only confirmed aliases before retrying.`,
    );
  }
  if ((mode & 0o7000) !== 0) {
    throw new Error(
      `Clear the special permission bits on ${join(root, path)} before distribution.`,
    );
  }
  return mode & 0o777;
}

interface ReplaceFileInput {
  readonly root: string;
  readonly path: string;
  readonly content: Uint8Array;
  readonly mode: number;
  readonly isNew: boolean;
  readonly check: () => Promise<void>;
}

export async function replaceFile(input: ReplaceFileInput) {
  const { root, path, content, mode, isNew, check } = input;
  const target = join(root, path);
  await check();
  await mkdir(dirname(target), { recursive: true });
  const temporary = `${target}.${randomUUID()}.tmp`;
  await using file = await open(temporary, "wx", 0o600);
  const staged = await file.stat({ bigint: true });
  try {
    await file.writeFile(content);
    await file.chmod(mode);
    await check();
    if (!(await isStagedFile(temporary, staged))) {
      throw new Error(`Staging file changed before publication: ${temporary}`);
    }
    if (isNew) {
      await link(temporary, target);
    } else {
      await rename(temporary, target);
    }
  } finally {
    if (await isStagedFile(temporary, staged)) {
      await rm(temporary, { force: true });
    }
  }
}

async function isStagedFile(path: string, staged: BigIntStats) {
  try {
    const current = await lstat(path, { bigint: true });
    return current.dev === staged.dev && current.ino === staged.ino;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return false;
    }
    throw error;
  }
}

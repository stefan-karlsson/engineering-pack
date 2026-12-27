import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, rename, rm } from "node:fs/promises";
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

  const { mode } = await lstat(join(root, path));
  if ((mode & 0o7000) !== 0) {
    throw new Error(
      `Clear the special permission bits on ${join(root, path)} before distribution.`,
    );
  }
  return mode & 0o777;
}

export async function replaceFile(
  root: string,
  path: string,
  content: Uint8Array,
) {
  const target = join(root, path);
  const permissions = await findFilePermissions(root, path);
  await mkdir(dirname(target), { recursive: true });
  const temporary = `${target}.${randomUUID()}.tmp`;
  const file = await open(
    temporary,
    "wx",
    permissions === undefined ? 0o644 : 0o600,
  );
  try {
    try {
      await file.writeFile(content);
      if (permissions !== undefined) {
        await file.chmod(permissions);
      }
    } finally {
      await file.close();
    }
    await rename(temporary, target);
  } finally {
    await rm(temporary, { force: true });
  }
}

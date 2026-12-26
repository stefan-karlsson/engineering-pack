import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { PackFile } from "../pack/PackFile.ts";
import type { Problem } from "../pack/Problem.ts";

/** Reads one file, or says why the pack cannot carry it unchanged. */
export async function readTextFile(
  root: string,
  path: string,
): Promise<PackFile | Problem> {
  const file = join(root, path);
  const kind = await findKind(file);

  if (kind !== "file") {
    return { path, message: wrongKindMessages[kind] };
  }

  const bytes = await readFile(file);
  const content = bytes.toString("utf8");
  const message = findTextMessage(bytes, content);

  return message === undefined ? { path, content } : { path, message };
}

/** Looks at the path itself. It does not follow a symbolic link. */
export async function findKind(
  path: string,
): Promise<"file" | "folder" | "link" | "missing" | "other"> {
  const stats = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") {
      return undefined;
    }

    throw error;
  });

  if (stats === undefined) {
    return "missing";
  }

  if (stats.isSymbolicLink()) {
    return "link";
  }

  if (stats.isDirectory()) {
    return "folder";
  }

  return stats.isFile() ? "file" : "other";
}

const wrongKindMessages = {
  folder: "Replace this folder with a file.",
  link: "Replace this symbolic link with a regular file or folder.",
  missing: "Add this file.",
  other: "Replace this with a regular file.",
};

function findTextMessage(bytes: Buffer, content: string): string | undefined {
  if (!Buffer.from(content, "utf8").equals(bytes)) {
    return "Save this file as UTF-8 text.";
  }

  if (content.startsWith("\uFEFF")) {
    return "Save this file as UTF-8 without a byte order mark.";
  }

  if (content.includes("\r")) {
    return "Save this file with LF line endings.";
  }

  return content.trim() === "" ? "Fill in this file. It is empty." : undefined;
}

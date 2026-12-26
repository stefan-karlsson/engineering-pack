import { mkdir, mkdtemp, rename, rm, rmdir, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { PackFile } from "../pack/PackFile.ts";
import { findKind } from "./readTextFile.ts";

interface WrittenPack {
  /** A work folder that could not be removed after the output was replaced. */
  readonly leftoverFolder?: string;
}

/**
 * Replaces the output folder. The files are written to a work folder first, so
 * an error before the replacement leaves the output as it was. After an error
 * during the replacement, it tries to put the output back. If that fails, or if
 * the process is killed then, the output can be missing. The work folder still
 * holds it, as `previous`.
 */
export async function writePack(
  outputFolder: string,
  files: readonly PackFile[],
): Promise<WrittenPack> {
  const outputKind = await findKind(outputFolder);

  if (outputKind !== "folder" && outputKind !== "missing") {
    throw new Error(
      `${outputFolder} is not a regular folder. Move it away and build again.`,
    );
  }

  const workFolder = await mkdtemp(join(dirname(outputFolder), ".dist-"));
  const next = join(workFolder, "next");
  const previous = join(workFolder, "previous");

  try {
    await writeFiles(next, files);
    await replaceFolder(outputFolder, next, previous, outputKind === "folder");
  } catch (error) {
    // Leaves `previous` alone. It is there only if it could not be put back.
    await rm(next, { recursive: true, force: true }).catch(() => undefined);
    await rmdir(workFolder).catch(() => undefined);
    throw error;
  }

  // The new output is in place, so a failure from here on is not a failed build.
  return rm(workFolder, { recursive: true }).then(
    () => ({}),
    () => ({ leftoverFolder: basename(workFolder) }),
  );
}

async function writeFiles(
  folder: string,
  files: readonly PackFile[],
): Promise<void> {
  for (const file of files) {
    const target = join(folder, file.path);

    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, file.content, { flag: "wx" });
  }
}

async function replaceFolder(
  outputFolder: string,
  next: string,
  previous: string,
  hasPrevious: boolean,
): Promise<void> {
  if (hasPrevious) {
    await rename(outputFolder, previous);
  }

  try {
    await rename(next, outputFolder);
  } catch (error) {
    if (hasPrevious) {
      await rename(previous, outputFolder).catch((restoreError: unknown) => {
        throw new Error(
          `The build failed and the previous output could not be put back. It is in ${previous}.`,
          { cause: restoreError },
        );
      });
    }

    throw error;
  }
}

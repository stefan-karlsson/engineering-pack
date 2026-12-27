import { execFileSync } from "node:child_process";
import { readlink } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { findFilePermissions, findPath } from "./nativeFiles.ts";
import type { OwnershipRoots } from "./ownershipConflicts.ts";

const maxAliases = 40;

export async function assertWorktreeRoot(
  project: string,
  env: NodeJS.ProcessEnv,
) {
  const marker = await findPath(project, ".git");
  if (marker !== "file" && marker !== "folder") {
    throw new Error("Use the root of a project Git checkout.");
  }

  const cleanEnv = Object.fromEntries(
    Object.entries(env).filter(([key]) => !key.startsWith("GIT_")),
  );
  try {
    const top = execFileSync(
      "git",
      ["rev-parse", "--is-inside-work-tree", "--show-toplevel"],
      {
        cwd: project,
        encoding: "utf8",
        env: {
          ...cleanEnv,
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_CONFIG_GLOBAL: "/dev/null",
          GIT_OPTIONAL_LOCKS: "0",
        },
        stdio: ["ignore", "pipe", "ignore"],
      },
    );
    if (top === `true\n${project}\n`) {
      return;
    }
  } catch {
    // Invalid markers and unavailable Git both prevent verification.
  }
  throw new Error(
    "Use the root of a valid Git worktree. Check Git and the .git directory or pointer.",
  );
}

export async function checkProjectDestinations(
  roots: OwnershipRoots,
  paths: readonly string[],
) {
  const { project, home, claudeHome, codexHome } = roots;
  const personal = await Promise.all(
    [
      claudeHome,
      codexHome,
      join(home, ".claude"),
      join(home, ".codex"),
      join(home, ".agents"),
    ].map(canonicalize),
  );
  if (project === home) {
    throw new Error("The project must be separate from the personal home.");
  }

  for (const path of paths) {
    // Reject links inside the project, so its path plus the relative path
    // identifies the destination even when the file is absent.
    await findFilePermissions(project, path);
    const destination = join(project, path);
    const overlap = personal.find((root) => pathsOverlap(root, destination));
    if (overlap !== undefined) {
      throw new Error(
        `The destination ${destination} overlaps personal configuration at ${overlap}.`,
      );
    }
  }
}

export function pathsOverlap(left: string, right: string) {
  return contains(left, right) || contains(right, left);
}

function contains(parent: string, child: string) {
  const path = relative(parent, child);
  return path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

/** Resolve links in every existing component, including links to absent roots. */
export async function canonicalize(path: string) {
  const components = path.split(sep);
  let current: string = sep;
  let aliases = 0;
  while (components.length > 0) {
    const component = components.shift();
    if (component === "" || component === ".") {
      continue;
    }
    if (component === "..") {
      current = dirname(current);
      continue;
    }
    if (component === undefined) {
      break;
    }

    const candidate = join(current, component);
    const target = await findLink(candidate);
    if (target === undefined) {
      current = candidate;
      continue;
    }
    aliases += 1;
    if (aliases > maxAliases) {
      throw new Error(
        `Too many symbolic links in personal configuration: ${path}`,
      );
    }
    if (isAbsolute(target)) {
      current = sep;
    }
    components.unshift(...target.split(sep));
  }
  return current;
}

async function findLink(path: string) {
  try {
    return await readlink(path);
  } catch (error) {
    if (
      error instanceof Error &&
      "code" in error &&
      (error.code === "EINVAL" || error.code === "ENOENT")
    ) {
      return undefined;
    }
    if (error instanceof Error && "code" in error && error.code === "ENOTDIR") {
      // Keep resolving the suffix so protection still covers a configured
      // directory underneath a managed file that already exists.
      return undefined;
    }
    throw error;
  }
}

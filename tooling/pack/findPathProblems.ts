import type { Problem } from "./Problem.ts";

const portableName = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/;

/** Windows keeps these names for devices, also with an ending such as `.md`. */
const reservedName = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

interface KnownPath {
  readonly path: string;
  readonly isFolder: boolean;
}

/**
 * Finds paths that cannot exist together, or not on every file system. Some
 * file systems see `Guide.md` and `guide.md` as one file.
 */
export function findPathProblems(paths: readonly string[]): readonly Problem[] {
  const known = new Map<string, KnownPath>();
  const problems: Problem[] = [];

  for (const path of paths) {
    if (path.split("/").some((name) => !portableName.test(name))) {
      problems.push({
        path,
        message:
          "Rename this path. Use only letters, digits, dots, hyphens and underscores, and start and end each name with a letter or digit.",
      });
    }

    if (path.split("/").some((name) => reservedName.test(name))) {
      problems.push({
        path,
        message:
          "Rename this path. Windows does not allow the names CON, PRN, AUX, NUL, COM1 to COM9 and LPT1 to LPT9, with or without an ending.",
      });
    }

    const clash = [...toFolders(path), { path, isFolder: false }]
      .map((part) => ({ part, other: register(known, part) }))
      .find(
        ({ part, other }) =>
          other.path !== part.path ||
          other.isFolder !== part.isFolder ||
          (other !== part && !part.isFolder),
      );

    if (clash !== undefined) {
      problems.push({
        path,
        message: `Rename this path. It clashes with ${clash.other.path}, which the pack also contains.`,
      });
    }
  }

  return problems;
}

/** Returns the path that took this place first. */
function register(known: Map<string, KnownPath>, part: KnownPath): KnownPath {
  const key = part.path.toLowerCase();
  const first = known.get(key) ?? part;

  known.set(key, first);

  return first;
}

function toFolders(path: string): readonly KnownPath[] {
  const names = path.split("/");

  return names.slice(0, -1).map((_name, index) => ({
    path: names.slice(0, index + 1).join("/"),
    isFolder: true,
  }));
}

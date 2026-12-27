import type { PackFile } from "./PackFile.ts";

const portable = "skills/review-change/";
const native = "codex/.agents/";
export const codexLauncherPath = "codex/.codex/review-change.sh";
export const isolationStop =
  "Independent Codex review is unavailable. Verify matching writable and restricted controls under the normal sandbox, then obtain separate maintainer approval before enabling mandatory review.";

export const codexLauncher = `#!/bin/sh
printf '%s\\n' '${isolationStop}' >&2
exit 3
`;

/** Codex discovers repository skills under .agents/skills. */
export function assembleCodexPack(
  files: readonly PackFile[],
): readonly PackFile[] {
  const assets = files.filter(({ path }) => path.startsWith(portable));
  return assets.length === 0
    ? []
    : [
        ...assets.map(({ path, content }) => ({
          path: `${native}${path}`,
          content,
        })),
        { path: codexLauncherPath, content: codexLauncher },
      ];
}

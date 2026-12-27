import { dirname, join } from "node:path";
import { findPath } from "./nativeFiles.ts";

export interface OwnershipRoots {
  readonly project: string;
  readonly home: string;
  readonly claudeHome: string;
  readonly codexHome: string;
}

const projectConflicts = [
  ".claude/commands/review-change.md",
  ".claude/agents/code-reviewer.md",
  ".codex/agents/code-reviewer.toml",
  ".codex/skills/review-change/SKILL.md",
];

export async function checkOtherOwners(roots: OwnershipRoots) {
  const { project, home, claudeHome, codexHome } = roots;
  const checks = [
    { root: project, paths: projectConflicts },
    { root: home, paths: [".agents/skills/review-change/SKILL.md"] },
    {
      root: claudeHome,
      paths: [
        "skills/review-change/SKILL.md",
        "commands/review-change.md",
        "agents/code-reviewer.md",
      ],
    },
    {
      root: codexHome,
      paths: [
        "skills/review-change/SKILL.md",
        "agents/code-reviewer.toml",
        "review-change.sh",
      ],
    },
  ];
  for (
    let ancestor = dirname(project);
    ancestor !== dirname(ancestor);
    ancestor = dirname(ancestor)
  ) {
    checks.push({
      root: ancestor,
      paths: [
        ".agents/skills/review-change/SKILL.md",
        ".claude/skills/review-change/SKILL.md",
        ...projectConflicts,
      ],
    });
  }

  const collisions = [];
  for (const { root, paths } of checks) {
    for (const path of paths) {
      if (await findPath(root, path)) {
        collisions.push(join(root, path));
      }
    }
  }
  if (collisions.length > 0) {
    throw new Error(
      `Resolve these competing owners before transfer:\n${collisions.join("\n")}`,
    );
  }
}

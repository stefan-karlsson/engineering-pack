import { findBrokenReferences } from "./findBrokenReferences.ts";
import type { PackFile } from "./PackFile.ts";
import type { Problem } from "./Problem.ts";
import { parseSkillFile } from "./parseSkillFile.ts";
import type { Skill } from "./Skill.ts";

interface ParsedSkills {
  readonly skills: readonly Skill[];
  readonly problems: readonly Problem[];
}

/** Reads the skills from files with paths such as `skills/<name>/SKILL.md`. */
export function parseSkills(files: readonly PackFile[]): ParsedSkills {
  if (files.length === 0) {
    return {
      skills: [],
      problems: [{ path: "skills", message: "Add at least one skill." }],
    };
  }

  const filesByFolder = Map.groupBy(files, (file) => toSkillFolder(file.path));
  const strayFiles = filesByFolder.get(undefined) ?? [];
  const parsed = [...filesByFolder].flatMap(([folder, skillFiles]) =>
    folder === undefined ? [] : [parseSkill(folder, skillFiles)],
  );
  const skills = parsed.flatMap((result) => result.skills);

  return {
    skills,
    problems: [
      ...strayFiles.map((file) => ({
        path: file.path,
        message: "Move this file into a skill folder.",
      })),
      ...parsed.flatMap((result) => result.problems),
      ...findNameProblems(skills),
    ],
  };
}

function toSkillFolder(path: string): string | undefined {
  const [root, folder, ...rest] = path.split("/");

  return rest.length === 0 ? undefined : `${root}/${folder}`;
}

function parseSkill(folder: string, files: readonly PackFile[]): ParsedSkills {
  const path = `${folder}/SKILL.md`;
  const definition = files.find((file) => file.path === path);
  const parsed = definition && parseSkillFile(definition);
  // Links are Markdown, so the metadata is left out. The file ships unchanged.
  const markdown = files.map((file) =>
    file === definition ? { path, content: parsed?.body ?? "" } : file,
  );
  const missing = {
    path: folder,
    message: "Add a SKILL.md file. The name is case-sensitive.",
  };

  return {
    skills: parsed?.metadata
      ? [{ name: parsed.metadata.name, folder, files }]
      : [],
    problems: [
      ...findExtraDefinitions(path, files),
      ...(parsed?.problems ?? [missing]),
      ...findBrokenReferences(folder, markdown),
    ],
  };
}

/** An agent could load a second definition that nobody checked. */
function findExtraDefinitions(
  path: string,
  files: readonly PackFile[],
): readonly Problem[] {
  return files
    .filter((file) => file.path !== path && /\/skill\.md$/i.test(file.path))
    .map((file) => ({
      path: file.path,
      message: `Rename this file, or move it to its own skill folder. A skill has one definition: ${path}.`,
    }));
}

function findNameProblems(skills: readonly Skill[]): readonly Problem[] {
  return skills.flatMap(({ name, folder }) => {
    const path = `${folder}/SKILL.md`;
    const duplicates = skills
      .filter((skill) => skill.name === name && skill.folder !== folder)
      .map((other) => ({
        path,
        message: `The name "${name}" is also used by ${other.folder}/SKILL.md. Give each skill its own name.`,
      }));

    return folder === `skills/${name}`
      ? duplicates
      : [
          {
            path,
            message: `The name "${name}" differs from the folder name. Rename one so they match.`,
          },
          ...duplicates,
        ];
  });
}

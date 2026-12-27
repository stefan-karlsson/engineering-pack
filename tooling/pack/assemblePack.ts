import { hash } from "node:crypto";
import { assembleClaudePack } from "./assembleClaudePack.ts";
import { assembleCodexPack } from "./assembleCodexPack.ts";
import { findPathProblems } from "./findPathProblems.ts";
import type { PackFile } from "./PackFile.ts";
import type { Problem } from "./Problem.ts";
import { Provenance } from "./Provenance.ts";
import { parseSkills } from "./parseSkills.ts";
import type { Skill } from "./Skill.ts";

/** The SHA-256 digest of https://www.apache.org/licenses/LICENSE-2.0.txt. */
const apacheLicenseDigest =
  "cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30";

export interface PackSource {
  readonly name: string;
  readonly version: string;
  readonly repository: string;
  readonly license: string;
  readonly notice: string;
  readonly skillFiles: readonly PackFile[];
}

export type AssembledPack =
  | { readonly kind: "assembled"; readonly files: readonly PackFile[] }
  | { readonly kind: "rejected"; readonly problems: readonly Problem[] };

/**
 * Turns the source into the files a user receives. Everything comes from the
 * skills that were checked. The result depends only on the source: no time,
 * machine path or file order reaches it.
 */
export function assemblePack(source: PackSource): AssembledPack {
  const { skills, problems: skillProblems } = parseSkills(source.skillFiles);
  const legalFiles = skills.flatMap((skill) => toLegalFiles(skill, source));
  const problems = [
    ...findLegalProblems(source),
    ...skillProblems,
    // Legal files come first, so a clash is reported on the file to rename.
    ...findPathProblems(
      [...legalFiles, ...source.skillFiles].map((file) => file.path),
    ),
  ];

  if (problems.length > 0) {
    return { kind: "rejected", problems: problems.toSorted(compareByPath) };
  }

  const portable = [...legalFiles, ...skills.flatMap((skill) => skill.files)];
  const files = [
    ...portable,
    ...assembleClaudePack(portable),
    ...assembleCodexPack(portable),
  ].toSorted(compareByPath);

  return {
    kind: "assembled",
    files: [toProvenance(source, files), ...files],
  };
}

function compareByPath(left: Problem | PackFile, right: Problem | PackFile) {
  if (left.path === right.path) {
    return 0;
  }

  return left.path < right.path ? -1 : 1;
}

/** Each skill folder carries the licence, so it can be copied on its own. */
function toLegalFiles(skill: Skill, source: PackSource): readonly PackFile[] {
  return [
    { path: `${skill.folder}/LICENSE`, content: source.license },
    { path: `${skill.folder}/NOTICE`, content: source.notice },
  ];
}

function findLegalProblems({ license }: PackSource): readonly Problem[] {
  return hash("sha256", license) === apacheLicenseDigest
    ? []
    : [
        {
          path: "LICENSE",
          message:
            "Restore the unchanged Apache License 2.0 text from https://www.apache.org/licenses/LICENSE-2.0.txt.",
        },
      ];
}

function toProvenance(
  source: PackSource,
  files: readonly PackFile[],
): PackFile {
  const provenance = Provenance.parse({
    name: source.name,
    version: source.version,
    source: source.repository,
    license: "Apache-2.0",
    files: files.map((file) => ({
      path: file.path,
      sha256: hash("sha256", file.content),
    })),
  });

  return {
    path: "provenance.json",
    content: `${JSON.stringify(provenance, null, 2)}\n`,
  };
}

import type { Dirent } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { PackSource } from "../pack/assemblePack.ts";
import type { PackFile } from "../pack/PackFile.ts";
import type { Problem } from "../pack/Problem.ts";
import { Provenance } from "../pack/Provenance.ts";
import { findKind, readTextFile } from "./readTextFile.ts";

export type ReadPackSource =
  | { readonly kind: "read"; readonly source: PackSource }
  | { readonly kind: "unreadable"; readonly problems: readonly Problem[] };

/** Git ignores these, so a reviewer would never see what is in them. */
const ignoredFolders = ["dist", "node_modules"];

const PackageJson = z.object({
  name: Provenance.shape.name,
  version: Provenance.shape.version,
  license: Provenance.shape.license,
  repository: z.object({
    url: z
      .string()
      .refine(isHttpsUrl, 'Write the "repository" "url" as an https URL.'),
  }),
});

/** Reads the pack source from a repository folder. It follows no links. */
export async function readPackSource(root: string): Promise<ReadPackSource> {
  const [packageJson, license, notice, skillFiles] = await Promise.all([
    readPackageJson(root),
    readTextFile(root, "LICENSE"),
    readTextFile(root, "NOTICE"),
    readSkillFiles(root),
  ]);
  const problems = [packageJson, license, notice, ...skillFiles].filter(
    isProblem,
  );

  if (
    isProblem(packageJson) ||
    isProblem(license) ||
    isProblem(notice) ||
    problems.length > 0
  ) {
    return { kind: "unreadable", problems };
  }

  return {
    kind: "read",
    source: {
      name: packageJson.name,
      version: packageJson.version,
      repository: packageJson.repository.url,
      license: license.content,
      notice: notice.content,
      skillFiles: skillFiles.flatMap((file) => (isProblem(file) ? [] : [file])),
    },
  };
}

/** The pattern in `Provenance` accepts `https://bad:port`, so this also parses. */
function isHttpsUrl(text: string): boolean {
  return Provenance.shape.source.safeParse(text).success && URL.canParse(text);
}

function isProblem(value: object): value is Problem {
  return "message" in value;
}

async function readPackageJson(
  root: string,
): Promise<z.infer<typeof PackageJson> | Problem> {
  const file = await readTextFile(root, "package.json");

  if (isProblem(file)) {
    return file;
  }

  const parsed = PackageJson.safeParse(parseJson(file.content));

  return parsed.success
    ? parsed.data
    : {
        path: file.path,
        message: parsed.error.issues.map(toPackageJsonMessage).join(" "),
      };
}

function toPackageJsonMessage(issue: z.core.$ZodIssue): string {
  if (issue.path.length === 0) {
    return "Correct the JSON.";
  }

  return issue.code === "invalid_type"
    ? `Add "${issue.path.join(".")}".`
    : issue.message;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

async function readSkillFiles(
  root: string,
): Promise<readonly (PackFile | Problem)[]> {
  const path = "skills";

  return (await findKind(join(root, path))) === "folder"
    ? await readFolder(root, path)
    : [
        {
          path,
          message:
            "Make this a regular folder. It is missing, a file or a symbolic link.",
        },
      ];
}

async function readFolder(
  root: string,
  folder: string,
): Promise<readonly (PackFile | Problem)[]> {
  const entries = await readdir(join(root, folder), { withFileTypes: true });
  const read = await Promise.all(
    entries.map((entry) => readEntry(root, `${folder}/${entry.name}`, entry)),
  );

  return read.flat();
}

async function readEntry(
  root: string,
  path: string,
  entry: Dirent,
): Promise<readonly (PackFile | Problem)[]> {
  if (ignoredFolders.includes(entry.name.toLowerCase())) {
    return [
      {
        path,
        message:
          "Remove or rename this. Git ignores this name, so its content would not be reviewed.",
      },
    ];
  }

  if (entry.isDirectory()) {
    return await readFolder(root, path);
  }

  if (entry.isFile() && !path.endsWith(".md")) {
    return [
      {
        path,
        message:
          "Remove this file. A skill holds only Markdown files with names that end in .md.",
      },
    ];
  }

  return [await readTextFile(root, path)];
}

import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

/** A made-up skill, unrelated to the ones in this repository. */
export function writeSkill(
  name: string,
  body = "Do the work.",
  extraMetadata = "",
): string {
  return `---\nname: ${name}\ndescription: Does one thing.\nlicense: Apache-2.0\n${extraMetadata}---\n\n${body}\n`;
}

/** The licence text is fixed, so the tests read the one in this repository. */
export const apacheLicense = await readFile(
  join(import.meta.dirname, "..", "..", "LICENSE"),
  "utf8",
);

const sampleFiles = {
  "package.json": `${JSON.stringify({
    name: "sample-pack",
    version: "1.2.3",
    license: "Apache-2.0",
    repository: { url: "https://example.com/sample-pack" },
  })}\n`,
  LICENSE: apacheLicense,
  NOTICE: "Sample notice.\n",
  "skills/alpha/SKILL.md": writeSkill(
    "alpha",
    "Read [more](references/more.md).",
  ),
  "skills/alpha/references/more.md": "More.\n",
};

interface TemporarySource extends AsyncDisposable {
  readonly root: string;
  /** An empty folder beside the source, for content that must stay unread. */
  readonly outside: string;
}

/**
 * Writes a small valid source from scratch in a new temporary folder. It never
 * copies files or links from the checkout, so no test can write through one.
 */
export async function createSource(
  changes: Readonly<Record<string, string | Buffer>> = {},
): Promise<TemporarySource> {
  const folder = await mkdtemp(join(tmpdir(), "pack-source-"));
  const root = join(folder, "source");
  const outside = join(folder, "outside");

  await mkdir(outside);

  for (const [path, content] of Object.entries({
    ...sampleFiles,
    ...changes,
  })) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), content);
  }

  return {
    root,
    outside,
    [Symbol.asyncDispose]: () => rm(folder, { recursive: true }),
  };
}

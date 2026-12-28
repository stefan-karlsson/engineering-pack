import { hash } from "node:crypto";
import { z } from "zod";
import { codexLauncher, codexLauncherPath } from "../pack/assembleCodexPack.ts";
import { claudeReaderTarget } from "../pack/claudeCommittedReader.ts";
import { Provenance } from "../pack/Provenance.ts";
import { readRequired } from "./nativeFiles.ts";

const skillFiles = [
  "SKILL.md",
  "LICENSE",
  "NOTICE",
  "references/example-reviews.md",
];
export const inlineReaderPaths = [
  ...skillFiles.map((name) => `.claude/skills/review-change/${name}`),
  ...skillFiles.map((name) => `.agents/skills/review-change/${name}`),
  ".codex/review-change.sh",
];

export const nativePaths = [...inlineReaderPaths, claudeReaderTarget];

const digest = z.string().regex(/^[0-9a-f]{64}$/);
export const Ownership = z
  .strictObject({
    format: z.literal(1),
    source: Provenance.shape.source,
    version: Provenance.shape.version,
    provenance: digest,
    independentReview: z.strictObject({
      claude: z.literal("blocked"),
      codex: z.literal("blocked"),
    }),
    files: z.array(z.strictObject({ path: z.string(), sha256: digest })),
  })
  .refine(
    ({ files }) =>
      [nativePaths, inlineReaderPaths].some(
        (paths) =>
          files.length === paths.length &&
          files.every(({ path }, position) => path === paths[position]),
      ),
    "Expected the exact native file list.",
  );
export type Ownership = z.infer<typeof Ownership>;
export const ownershipPath = "engineering-pack.lock.json";

export async function readApprovedAssets(folder: string, pin: string) {
  const bytes = await readRequired(folder, "provenance.json");
  if (hash("sha256", bytes) !== digest.parse(pin)) {
    throw new Error("The build provenance differs from the approved digest.");
  }

  const provenance = Provenance.parse(JSON.parse(bytes.toString("utf8")));
  const assets = nativePaths.map((path) => {
    const target = path.startsWith(".claude/") ? "claude" : "codex";
    return { path, sourcePath: `${target}/${path}` };
  });
  const expected = new Set(assets.map(({ sourcePath }) => sourcePath));
  const unknown = provenance.files.find(
    ({ path }) =>
      (path.startsWith("claude/.claude/") || path.startsWith("codex/")) &&
      !expected.has(path),
  );
  if (unknown !== undefined) {
    throw new Error(
      `The approved build names a new native file: ${unknown.path}. Review the distribution list.`,
    );
  }

  const files = await Promise.all(
    assets.map(async ({ path, sourcePath }) => {
      const records = provenance.files.filter(
        (file) => file.path === sourcePath,
      );
      const content = await readRequired(folder, sourcePath);
      const sha256 = hash("sha256", content);
      if (records.length !== 1 || records[0]?.sha256 !== sha256) {
        throw new Error(`The approved inventory does not match ${sourcePath}.`);
      }
      if (
        sourcePath === codexLauncherPath &&
        content.toString("utf8") !== codexLauncher
      ) {
        throw new Error(
          "The Codex launcher must keep the independent-review stop.",
        );
      }
      return { path, sha256, content };
    }),
  );

  const record = Ownership.parse({
    format: 1,
    source: provenance.source,
    version: provenance.version,
    provenance: pin,
    independentReview: { claude: "blocked", codex: "blocked" },
    files: files.map(({ path, sha256 }) => ({ path, sha256 })),
  });

  return { files, record };
}

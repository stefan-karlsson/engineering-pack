import { posix } from "node:path";
import { lexer, walkTokens } from "marked";
import type { PackFile } from "./PackFile.ts";
import type { Problem } from "./Problem.ts";

interface MarkdownLinks {
  /** Web and mail addresses are left out. */
  readonly links: readonly string[];
  /** True when the text has a link or image written as HTML. */
  readonly hasHtmlLink: boolean;
}

const externalLink = /^(?:https?:\/\/[^/]|mailto:.)/i;
const localLink = /^[A-Za-z0-9._/-]+$/;
const htmlLink = /\s(?:href|src)\s*=/i;

/**
 * Finds links that would not work once the skill folder is copied elsewhere.
 * `files` holds every file in the folder, with the metadata left out of the text.
 */
export function findBrokenReferences(
  skillFolder: string,
  files: readonly PackFile[],
): readonly Problem[] {
  const paths = new Set(files.map((file) => file.path));

  return files.flatMap((file) => {
    const { links, hasHtmlLink } = findLinks(file.content);
    const messages = links.flatMap((link) => {
      const reason = findReason(link, file, skillFolder, paths);

      return reason === undefined ? [] : [`The link "${link}" ${reason}`];
    });

    return [
      ...messages,
      ...(hasHtmlLink ? ["Write HTML links and images as Markdown."] : []),
    ].map((message) => ({ path: file.path, message }));
  });
}

function findLinks(markdown: string): MarkdownLinks {
  const links = new Set<string>();
  let hasHtmlLink = false;

  walkTokens(lexer(markdown), (token) => {
    if (
      token.type === "link" ||
      token.type === "image" ||
      token.type === "def"
    ) {
      links.add(token.href);
    }

    if (token.type === "html" && htmlLink.test(token.raw)) {
      hasHtmlLink = true;
    }
  });

  return {
    links: [...links].filter((link) => !externalLink.test(link)),
    hasHtmlLink,
  };
}

function findReason(
  link: string,
  file: PackFile,
  skillFolder: string,
  paths: ReadonlySet<string>,
): string | undefined {
  if (link.includes("#")) {
    return "points at a heading. Link to the whole file, because headings are not checked.";
  }

  if (link.startsWith("/") || !localLink.test(link)) {
    return "is not allowed. Use a relative path of letters, digits, dots, hyphens and underscores, or an http, https or mailto address.";
  }

  const target = posix.join(posix.dirname(file.path), link);
  const steps = findFoldersOnTheWay(posix.dirname(file.path), link);

  if (
    [...steps, target].some((path) => !`${path}/`.startsWith(`${skillFolder}/`))
  ) {
    return "leaves the skill folder. Move the file into the folder or link to a public URL.";
  }

  const missingFolder = steps.find(
    (folder) => ![...paths].some((path) => path.startsWith(`${folder}/`)),
  );

  const missing = paths.has(target) ? missingFolder : target;

  return missing === undefined
    ? undefined
    : `is broken: ${missing} does not exist. Correct the link or add the file.`;
}

/** Lists each folder the link passes, so `missing/../SKILL.md` is not accepted. */
function findFoldersOnTheWay(start: string, link: string): readonly string[] {
  const segments = link.split("/").slice(0, -1);

  return segments.map((_segment, index) =>
    posix.join(start, ...segments.slice(0, index + 1)),
  );
}

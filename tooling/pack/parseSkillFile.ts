import {
  type Document,
  isAlias,
  isScalar,
  LineCounter,
  parseDocument,
  visit,
} from "yaml";
import type { z } from "zod";
import type { PackFile } from "./PackFile.ts";
import type { Problem } from "./Problem.ts";
import { SkillMetadata } from "./SkillMetadata.ts";

interface ParsedSkillFile {
  /** Missing when the file has problems. */
  readonly metadata?: SkillMetadata;
  /** The Markdown below the metadata. Empty when it cannot be told apart. */
  readonly body: string;
  readonly problems: readonly Problem[];
}

interface ParsedMetadata {
  /** Missing when there are messages. */
  readonly metadata?: SkillMetadata;
  /** What to correct in the metadata. */
  readonly messages: readonly string[];
}

const delimiter = "---";

/** Splits a SKILL.md file once, into its metadata and its Markdown. */
export function parseSkillFile(file: PackFile): ParsedSkillFile {
  const lines = file.content.split("\n");
  // The first line that looks like a delimiter ends the metadata, as in other tools.
  const end = lines.findIndex(
    (line, index) => index > 0 && /^---\s*$/.test(line),
  );

  if (lines[0] !== delimiter || lines[end] !== delimiter) {
    return {
      body: "",
      problems: toProblems(file, [
        'Start the file with a line "---", then the metadata, then another line "---". Write nothing else on those two lines.',
      ]),
    };
  }

  const body = lines.slice(end + 1).join("\n");
  const parsed = parseMetadata(lines.slice(1, end).join("\n"));
  const messages = [
    ...parsed.messages,
    ...(body.trim() === "" ? ["Add the instructions below the metadata."] : []),
  ];

  return {
    ...(parsed.metadata === undefined ? {} : { metadata: parsed.metadata }),
    body,
    problems: toProblems(file, messages),
  };
}

function parseMetadata(yaml: string): ParsedMetadata {
  const lines = new LineCounter();
  const document = parseDocument(yaml, {
    lineCounter: lines,
    prettyErrors: false,
  });
  const messages = findYamlMessages(document, lines);

  if (messages.length > 0) {
    return { messages };
  }

  const parsed = SkillMetadata.safeParse(document.toJS());

  return parsed.success
    ? { metadata: parsed.data, messages }
    : { messages: parsed.error.issues.map(toMessage) };
}

/**
 * Finds everything that another YAML parser could reject or read differently.
 * It looks at the YAML itself, because converting it turns every name into text.
 */
function findYamlMessages(
  document: Document.Parsed,
  lines: LineCounter,
): readonly string[] {
  // The metadata starts on the second line of the file, after "---".
  const toLine = (offset = 0) => lines.linePos(offset).line + 1;
  const messages = [...document.errors, ...document.warnings]
    .filter((problem) => problem.code !== "TAG_RESOLVE_FAILED")
    .map(
      (problem) =>
        `Correct the YAML on line ${toLine(problem.pos[0])}: ${problem.message}`,
    );

  visit(document, {
    Alias: (_key, alias) => {
      messages.push(
        `Replace "*${alias.source}" on line ${toLine(alias.range?.[0])} with its value, or put it in quotes. This pack does not use YAML aliases.`,
      );
    },
    Value: (_key, node) => {
      if (node.tag !== undefined) {
        messages.push(
          `Remove the YAML tag on line ${toLine(node.range?.[0])}. This pack uses no tags, such as "!!str".`,
        );
      }
    },
    Pair: (_key, { key }) => {
      if (isAlias(key) || (isScalar(key) && typeof key.value === "string")) {
        return;
      }

      const [offset] =
        (key as { range?: readonly number[] } | null)?.range ?? [];
      messages.push(
        `Write the name on line ${toLine(offset)} as text. Put a number, true, false or null in quotes, and do not use a list or fields as a name.`,
      );
    },
  });

  return messages;
}

function toProblems(
  file: PackFile,
  messages: readonly string[],
): readonly Problem[] {
  return messages.map((message) => ({ path: file.path, message }));
}

function toMessage(issue: z.core.$ZodIssue): string {
  if (issue.code === "unrecognized_keys") {
    const fields = issue.keys.map((key) => `"${key}"`).join(", ");
    const known = Object.keys(SkillMetadata.shape).join(", ");

    return `Remove ${fields} from the metadata. This pack uses only: ${known}.`;
  }

  return issue.path.length === 0
    ? 'Write the metadata as YAML fields, such as "name: review-change".'
    : issue.message;
}

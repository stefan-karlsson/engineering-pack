import { isUtf8 } from "node:buffer";

import { runGit } from "./runGit.ts";

const longestTimeLimit = 600_000;

type AskGit = (...parameters: readonly string[]) => Promise<Buffer>;

/** The two ways to ask Git something about one folder. */
export interface GitQuestions {
  /** Any exit code other than 0 is a failure. */
  readonly ask: AskGit;
  /** Exit code 1 means that nothing was found, and gives no bytes. */
  readonly find: AskGit;
}

export interface CreateGitQuestionsInput {
  readonly folder: string;
  /** Milliseconds for one command, as a whole number up to ten minutes. */
  readonly timeLimit: number;
}

/** Throws for a time limit that would switch the limit off, such as 0. */
export function createGitQuestions(
  input: CreateGitQuestionsInput,
): GitQuestions {
  const { timeLimit } = input;
  if (
    !Number.isInteger(timeLimit) ||
    timeLimit < 1 ||
    timeLimit > longestTimeLimit
  ) {
    throw new RangeError(
      `The time limit is ${timeLimit}. It must be a whole number of milliseconds from 1 to ${longestTimeLimit}.`,
    );
  }

  return {
    ask: (...parameters) =>
      runGit({ ...input, parameters, canFindNothing: false }),
    find: (...parameters) =>
      runGit({ ...input, parameters, canFindNothing: true }),
  };
}

/** Reads an answer of one line, or empty text when there is none. */
export function toLine(output: Buffer): string {
  return toLines(output)[0] ?? "";
}

/** Throws when a line is not text. */
export function toLines(output: Buffer): readonly string[] {
  return splitLines(output).map(toText);
}

/**
 * Leaves out the lines that are not text. Only for a search by exact name,
 * which such a line can never match.
 */
export function toTextLines(output: Buffer): readonly string[] {
  return splitLines(output).filter(isUtf8).map(toText);
}

/**
 * Splits the output of a command that ran with `-z`. Throws when a field is not
 * text.
 */
export function toFields(output: Buffer): readonly string[] {
  return split(output, "\0").slice(0, -1).map(toText);
}

function splitLines(output: Buffer): readonly Buffer[] {
  return split(output, "\n").filter((line) => line.length > 0);
}

/** Latin-1 has one character for each byte, so this changes no byte. */
function split(output: Buffer, separator: string): readonly Buffer[] {
  return output
    .toString("latin1")
    .split(separator)
    .map((part) => Buffer.from(part, "latin1"));
}

/**
 * Git stores names as bytes. Replacing the bytes that are not UTF-8 would turn
 * different names into the same text, so they are refused.
 */
function toText(bytes: Buffer): string {
  if (!isUtf8(bytes)) {
    throw new Error(
      `Git gave a name that is not valid UTF-8: "${escapeBytes(bytes)}". It is refused, because different names could then look the same.`,
    );
  }

  return bytes.toString("utf8");
}

function escapeBytes(bytes: Buffer): string {
  return bytes
    .toString("latin1")
    .replace(
      /[^ -~]|["\\]/g,
      (character) =>
        `\\x${character.charCodeAt(0).toString(16).padStart(2, "0")}`,
    );
}

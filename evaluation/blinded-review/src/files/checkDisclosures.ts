import type { TextFile } from './safeFiles.ts';

/** A shorter term joined without spaces would match by accident. */
const shortestJoinedTerm = 8;

interface CheckDisclosuresInput {
  readonly files: readonly TextFile[];
  /** Found in any spelling, also as separate words. */
  readonly terms: readonly string[];
  /**
   * Identifiers of the key. They are found only when written as one word,
   * because a good review can use the same words in a sentence.
   */
  readonly identifiers?: readonly string[];
}

/**
 * Refuses files that hold one of the terms, in a path or in the text. Case,
 * punctuation, line breaks, camel case and invisible characters do not hide a
 * term. A paraphrase does, so a person must still read the files.
 */
function checkDisclosures(input: CheckDisclosuresInput) {
  const { files, terms } = input;
  const wanted = [...new Set(terms)].map((term) => ({
    term,
    words: toWords(term),
  }));
  const problems = files.flatMap(({ path, text }) => {
    const words = ` ${toWords(`${path}\n${text}`)} `;
    const joined = words.replaceAll(' ', '');

    return wanted
      .filter(({ words: termWords }) => {
        const joinedTerm = termWords.replaceAll(' ', '');

        return (
          words.includes(` ${termWords} `) ||
          (joinedTerm.length >= shortestJoinedTerm &&
            joined.includes(joinedTerm))
        );
      })
      .map(({ term }) => `${path} names "${term}".`);
  });

  problems.push(...listIdentifiers(input));

  if (problems.length > 0) {
    throw new Error(`These files give something away. ${problems.join(' ')}`);
  }
}

function listIdentifiers(input: CheckDisclosuresInput) {
  const { files, identifiers = [] } = input;

  return files.flatMap(({ path, text }) =>
    identifiers
      .filter((identifier) =>
        new RegExp(identifier.replaceAll('-', '[-_]?'), 'i').test(
          `${path}\n${text}`,
        ),
      )
      .map((identifier) => `${path} names "${identifier}".`),
  );
}

/** Lists the sentences of a key that a text repeats. */
function findKeyTexts(input: {
  readonly text: string;
  readonly keyTexts: readonly string[];
}) {
  const words = ` ${toWords(input.text)} `;

  return [...new Set(input.keyTexts)].filter((keyText) =>
    words.includes(` ${toWords(keyText)} `),
  );
}

function toWords(text: string) {
  return text
    .normalize('NFKC')
    .replaceAll(/\p{Cf}/gu, '')
    .replaceAll(/(?<=[\p{Ll}\p{N}])(?=\p{Lu})/gu, ' ')
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export { checkDisclosures, findKeyTexts };

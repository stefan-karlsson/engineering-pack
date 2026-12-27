import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import {
  keyWords,
  listCaseNames,
  listDefectNames,
  listKeyTexts,
  listReviewerNames,
} from '../batch/listSecrets.ts';
import {
  type BatchPlace,
  type OpenBatch,
  writeBatchFile,
} from '../batch/readBatch.ts';
import { withBatch } from '../batch/withBatch.ts';
import {
  type RecordedResponses,
  ResponseNotes,
  RunRecords,
} from '../contracts/batchContracts.ts';
import { checkDisclosures, findKeyTexts } from '../files/checkDisclosures.ts';
import {
  checkRealFolder,
  checkSeparateFolders,
  parseContract,
  readContract,
  readTextFile,
  toJsonFile,
} from '../files/safeFiles.ts';
import { toDigest } from '../files/toDigest.ts';
import { checkRuns } from './checkRuns.ts';

interface RecordResponsesInput extends BatchPlace {
  readonly runsFile: string;
  /** Holds one `<trialId>.md` per run. */
  readonly responsesFolder: string;
  /** Needed when the curator changed a response or looked into its words. */
  readonly notesFile?: string | undefined;
}

/**
 * Checks every run and response against the frozen batch and stores them once.
 * Later hand-outs all come from the stored file.
 */
async function recordResponses(input: RecordResponsesInput) {
  return withBatch(input, (open) => storeResponses({ ...input, open }));
}

interface StoreResponsesInput extends RecordResponsesInput {
  readonly open: OpenBatch;
}

async function storeResponses(input: StoreResponsesInput) {
  const { batchFolder, runsFile, responsesFolder, notesFile, open } = input;
  const { batch, families, frozenDigest, kept } = open;
  const { text: runsText } = await readTextFile(runsFile);

  if (toDigest(runsText) !== kept.runs) {
    throw new Error('The run records are not the ones the runner reported.');
  }

  const records = parseContract({
    path: runsFile,
    schema: RunRecords,
    text: runsText,
  });
  checkRuns({ batch, frozenDigest, records });
  await checkSeparateFolders({
    folders: [
      input.casesFolder,
      input.keysFolder,
      batchFolder,
      responsesFolder,
    ],
  });
  const notes = notesFile
    ? await readContract({ path: notesFile, schema: ResponseNotes })
    : [];
  const texts = await readResponses({ responsesFolder, records, notes });
  checkDisclosures({
    files: records.runs.map(({ trialId, observedChecks }) => ({
      path: 'response.md',
      text: `${texts.get(trialId)}\n${JSON.stringify(observedChecks)}`,
      isExecutable: false,
    })),
    terms: [
      ...keyWords,
      ...listCaseNames(families),
      ...listReviewerNames(batch),
    ],
    identifiers: listDefectNames(families),
  });
  checkKeyTexts({ texts, notes, keyTexts: listKeyTexts(families) });
  const recorded: RecordedResponses = {
    batchDigest: frozenDigest,
    runsDigest: toDigest(runsText),
    responses: records.runs.map(({ trialId, observedChecks }) => {
      const text = texts.get(trialId) ?? '';

      return {
        trialId,
        text,
        claimNumbers: listClaimNumbers({ name: trialId, text }),
        observedChecks,
      };
    }),
  };
  const { text } = toJsonFile({ path: '', value: recorded });
  await writeBatchFile({ batchFolder, path: 'responses.json', text });

  return {
    responses: recorded.responses.length,
    responsesDigest: toDigest(text),
  };
}

interface ReadResponsesInput {
  readonly responsesFolder: string;
  readonly records: RunRecords;
  readonly notes: ResponseNotes;
}

/** Reads each response. One that the run did not give needs a note. */
async function readResponses(input: ReadResponsesInput) {
  const { responsesFolder, records, notes } = input;
  await checkRealFolder(responsesFolder);
  const expected = records.runs.map(({ trialId }) => `${trialId}.md`);
  const found = await readdir(responsesFolder);

  if (expected.toSorted().join() !== found.toSorted().join()) {
    throw new Error(
      'Every trial needs one response, and no file may be extra.',
    );
  }

  return new Map(
    await Promise.all(
      records.runs.map(async ({ trialId, responseDigest }) => {
        const { text } = await readTextFile(
          join(responsesFolder, `${trialId}.md`),
        );
        const digest = toDigest(text);
        const isExplained =
          digest === responseDigest ||
          notes.some(
            (note) =>
              note.kind === 'edited' &&
              note.trialId === trialId &&
              note.preparedDigest === digest,
          );

        if (!isExplained) {
          throw new Error(
            `The response of ${trialId} is not the one the run recorded.`,
          );
        }

        return [trialId, text] as const;
      }),
    ),
  );
}

interface CheckKeyTextsInput {
  readonly texts: ReadonlyMap<string, string>;
  readonly notes: ResponseNotes;
  readonly keyTexts: readonly string[];
}

/**
 * A good review can use the words of a key. It can also mean that the key
 * leaked. The text stays as it is, and a person writes down which one it is.
 */
function checkKeyTexts(input: CheckKeyTextsInput) {
  const { texts, notes, keyTexts } = input;
  const unchecked = [...texts].flatMap(([trialId, text]) => {
    const found = findKeyTexts({ text, keyTexts });
    const isChecked = notes.some(
      (note) => note.kind === 'key-text-checked' && note.trialId === trialId,
    );

    return found.length > 0 && !isChecked
      ? [`${trialId} holds "${found.join('", "')}".`]
      : [];
  });

  if (unchecked.length > 0) {
    throw new Error(
      `These responses use the words of a key. Find out why, and add a key-text-checked note. Do not change the response. ${unchecked.join(' ')}`,
    );
  }
}

interface ListClaimNumbersInput {
  readonly name: string;
  readonly text: string;
}

/** Claims are numbered lines, from 1 and without gaps. */
function listClaimNumbers(input: ListClaimNumbersInput) {
  const numbers = [...input.text.matchAll(/^(?<claim>\d+)\. /gm)].map((match) =>
    Number(match.groups?.claim),
  );

  if (numbers.some((number, index) => number !== index + 1)) {
    throw new Error(`Number the claims of ${input.name} from 1 without gaps.`);
  }

  return numbers;
}

export type { RecordResponsesInput };
export { listClaimNumbers, recordResponses };

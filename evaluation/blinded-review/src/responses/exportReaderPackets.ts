import { claimFolder, toHandOverMark } from '../batch/claimFolder.ts';
import {
  keyWords,
  listCaseNames,
  listDefectNames,
  listReviewerNames,
} from '../batch/listSecrets.ts';
import {
  type BatchPlace,
  type OpenBatch,
  readRecordedResponses,
} from '../batch/readBatch.ts';
import { withBatch } from '../batch/withBatch.ts';
import type { ReviewCase } from '../cases/readCaseSet.ts';
import type {
  Assignment,
  RecordedResponses,
} from '../contracts/batchContracts.ts';
import type { ReaderIndex } from '../contracts/gradingContracts.ts';
import { checkDisclosures } from '../files/checkDisclosures.ts';
import { type TextFile, toJsonFile, writeFolder } from '../files/safeFiles.ts';
import { toRosterCase } from './toRosterCase.ts';

interface ExportReaderPacketsInput extends BatchPlace {
  /** Holds one folder per reader. Send each reader only their own. */
  readonly outFolder: string;
  /** Leaves out every case that this earlier version already handed out. */
  readonly newSince?: number | undefined;
}

/** Writes a packet per reader with only the cases and responses they grade. */
async function exportReaderPackets(input: ExportReaderPacketsInput) {
  return withBatch(input, (open) => writePackets({ ...input, open }));
}

interface WritePacketsInput extends ExportReaderPacketsInput {
  readonly open: OpenBatch;
}

async function writePackets(input: WritePacketsInput) {
  const { batchFolder, outFolder, newSince, open } = input;
  const { batch, families, versions } = open;
  const earlier = versions.find(
    ({ batch: { version } }) => version === newSince,
  );

  if (newSince !== undefined && !earlier) {
    throw new Error(`The batch has no version ${newSince}.`);
  }

  const { responses } = await readRecordedResponses({ batchFolder, open });
  const handedOut = (earlier?.batch.assignments ?? []).map(
    ({ readerCaseId }) => readerCaseId,
  );
  const assignments = batch.assignments.filter(
    ({ readerCaseId }) => !handedOut.includes(readerCaseId),
  );
  const cases = families.flatMap(({ defective, clean }) => [defective, clean]);
  const readerIds = [
    ...new Set(assignments.flatMap((assignment) => assignment.readerIds)),
  ];

  if (readerIds.length === 0) {
    throw new Error('No reader has a new case.');
  }

  const files = [
    toHandOverMark(),
    ...readerIds.flatMap((readerId) => [
      toHandOverMark(readerId),
      ...toPacket({ readerId, assignments, responses, cases }),
    ]),
  ];
  checkDisclosures({
    files,
    terms: [
      ...keyWords,
      ...listCaseNames(families),
      ...listReviewerNames(batch),
    ],
    identifiers: listDefectNames(families),
  });
  const folder = await claimFolder({
    ...input,
    practicePlace: batch.practicePlace,
    folder: outFolder,
  });
  await writeFolder({ folder, files });

  return { readers: readerIds, cases: assignments.length };
}

interface ToPacketInput {
  readonly readerId: string;
  readonly assignments: readonly Assignment[];
  readonly responses: RecordedResponses['responses'];
  readonly cases: readonly ReviewCase[];
}

function toPacket(input: ToPacketInput): readonly TextFile[] {
  const { readerId, assignments, responses, cases } = input;
  const mine = assignments
    .filter(({ readerIds }) => readerIds.includes(readerId))
    .toSorted((left, right) =>
      left.readerCaseId.localeCompare(right.readerCaseId),
    );
  const index: ReaderIndex = {
    readerId,
    cases: mine.map((assignment) => {
      const { caseId: _, ...known } = toRosterCase({ assignment, responses });

      return known;
    }),
  };

  return [
    toJsonFile({ path: 'index.json', value: index }),
    ...mine.flatMap((assignment) =>
      toCaseFiles({ assignment, responses, cases }),
    ),
  ].map((file) => ({ ...file, path: `${readerId}/${file.path}` }));
}

interface ToCaseFilesInput {
  readonly assignment: Assignment;
  readonly responses: RecordedResponses['responses'];
  readonly cases: readonly ReviewCase[];
}

/** The files of one case and its responses, under the names readers see. */
function toCaseFiles(input: ToCaseFilesInput): readonly TextFile[] {
  const { assignment, responses, cases } = input;
  const { caseId, readerCaseId } = assignment;

  return [
    ...cases
      .filter(({ key }) => key.caseId === caseId)
      .flatMap(({ files }) =>
        files.map((file) => ({
          ...file,
          path: `cases/${readerCaseId}/${file.path}`,
        })),
      ),
    ...assignment.responses.map(({ responseId, trialId }) => ({
      path: `responses/${responseId}.md`,
      text: responses.find((item) => item.trialId === trialId)?.text ?? '',
      isExecutable: false,
    })),
  ];
}

export type { ExportReaderPacketsInput };
export { exportReaderPackets, toCaseFiles };

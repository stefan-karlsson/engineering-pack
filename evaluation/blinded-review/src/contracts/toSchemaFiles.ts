import * as zod from 'zod';
import {
  Batch,
  GradingTeam,
  KeptReceipts,
  KeyRelease,
  RecordedResponses,
  ResponseNotes,
  RunnerIndex,
  RunRecords,
  TrialPlan,
} from './batchContracts.ts';
import { CaseCommitment, CaseCounts, CaseKey } from './caseContracts.ts';
import {
  Adjudication,
  ClaimReading,
  KeyComparison,
  PracticeBar,
  PracticeRoster,
  ReaderIndex,
  ReleasedKey,
} from './gradingContracts.ts';

const publishedContracts = {
  adjudication: Adjudication,
  batch: Batch,
  'case-commitment': CaseCommitment,
  'case-counts': CaseCounts,
  'case-key': CaseKey,
  'claim-reading': ClaimReading,
  'grading-team': GradingTeam,
  'kept-receipts': KeptReceipts,
  'key-comparison': KeyComparison,
  'key-release': KeyRelease,
  'practice-bar': PracticeBar,
  'practice-roster': PracticeRoster,
  'reader-index': ReaderIndex,
  'recorded-responses': RecordedResponses,
  'released-key': ReleasedKey,
  'response-notes': ResponseNotes,
  'run-records': RunRecords,
  'runner-index': RunnerIndex,
  'trial-plan': TrialPlan,
};

/** JSON Schema leaves out the rules that compare two fields. Zod checks them. */
function toSchemaFiles() {
  return Object.entries(publishedContracts).map(([name, contract]) => ({
    fileName: `${name}.schema.json`,
    text: `${JSON.stringify(zod.toJSONSchema(contract), null, 2)}\n`,
  }));
}

export { toSchemaFiles };

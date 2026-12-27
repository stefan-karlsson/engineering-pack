import * as zod from 'zod';
import {
  Digest,
  Identifier,
  isWithoutRepeats,
  Snapshot,
  Text,
} from './caseContracts.ts';

const ObservedChecks = zod
  .array(
    zod.strictObject({
      command: Text,
      outcome: zod.enum(['passed', 'failed']),
    }),
  )
  .nullable();

const PlannedTrial = zod.strictObject({
  trialId: Identifier,
  caseId: Identifier,
  condition: Identifier,
  harness: Identifier,
});

/** Which reviewer gets which case. Every reviewer gets the whole set. */
const TrialPlan = zod.strictObject({
  seal: Digest,
  /** Other words that would tell a reader who wrote a response. */
  revealingTerms: zod.array(Text),
  trials: zod
    .array(PlannedTrial)
    .min(1)
    .refine(
      (trials) => isWithoutRepeats(trials.map(({ trialId }) => trialId)),
      'Each trial appears once.',
    ),
});

const ReaderIds = zod
  .tuple([Identifier, Identifier])
  .refine(([first, second]) => first !== second, 'A pair is two people.');

const Recusal = zod.strictObject({
  personId: Identifier,
  familyId: Identifier,
  reason: Text,
});

/** Everyone in a trial, by opaque identifier. Nobody has two roles. */
const GradingTeam = zod
  .strictObject({
    curatorId: Identifier,
    adjudicatorIds: zod.array(Identifier).min(1),
    /** Working pairs and cover pairs. Each has practised together. */
    readerPairs: zod
      .array(zod.strictObject({ pairId: Identifier, readerIds: ReaderIds }))
      .min(2),
    /** A person or an automated service. */
    trialRunnerIds: zod.array(Identifier).min(1),
    skillAuthorIds: zod.array(Identifier),
    recusals: zod.array(Recusal),
  })
  .refine(
    (team) =>
      isWithoutRepeats([
        team.curatorId,
        ...team.adjudicatorIds,
        ...team.readerPairs.flatMap(({ readerIds }) => readerIds),
        ...team.trialRunnerIds,
        ...team.skillAuthorIds,
      ]),
    'Each person has one role, and each reader is in one pair.',
  )
  .refine(
    (team) => isWithoutRepeats(team.readerPairs.map(({ pairId }) => pairId)),
    'Each pair identifier appears once.',
  );

/** One case for one reader pair, under the names that the readers see. */
const Assignment = zod.strictObject({
  caseId: Identifier,
  familyId: Identifier,
  readerCaseId: Identifier,
  pairId: Identifier,
  readerIds: ReaderIds,
  adjudicatorId: Identifier,
  responses: zod
    .array(zod.strictObject({ responseId: Identifier, trialId: Identifier }))
    .min(1),
});

const ReplacedAssignment = zod.strictObject({
  ...Assignment.shape,
  /** The first version that no longer has this assignment. */
  replacedInVersion: zod.int().min(2),
  because: zod.enum([
    'reader-recusal',
    'adjudicator-recusal',
    'family-retired',
  ]),
});

/**
 * Everything that is fixed before the first trial: the plan, the scope, the
 * team and every opaque name. A recusal makes a new version that can only move
 * assignments and add to the history.
 */
const Batch = zod
  .strictObject({
    version: zod.int().positive(),
    seal: Digest,
    revealingTerms: zod.array(Text),
    trials: zod.array(
      zod.strictObject({
        ...PlannedTrial.shape,
        inputId: Identifier,
        snapshot: Snapshot,
      }),
    ),
    team: GradingTeam,
    /** The approved practice bar. */
    bar: Digest,
    /** The practice record of each pair, made again at the freeze. */
    practice: zod.array(
      zod.strictObject({ pairId: Identifier, digest: Digest }),
    ),
    /** The real path of the practice folder at the freeze. */
    practicePlace: zod.string().min(1),
    assignments: zod.array(Assignment).min(1),
    laterRecusals: zod.array(Recusal),
    replaced: zod.array(ReplacedAssignment),
    /** Families that nobody could grade blind any more. */
    retired: zod.array(
      zod.strictObject({ familyId: Identifier, reason: Text }),
    ),
  })
  .refine(
    ({ trials, assignments, replaced }) =>
      isWithoutRepeats(trials.map(({ inputId }) => inputId)) &&
      isWithoutRepeats(assignments.map(({ caseId }) => caseId)) &&
      isWithoutRepeats(assignments.map(({ readerCaseId }) => readerCaseId)) &&
      isWithoutRepeats(
        [
          ...assignments,
          ...replaced.filter(
            ({ because }) => because !== 'adjudicator-recusal',
          ),
        ].flatMap(({ responses }) =>
          responses.map(({ responseId }) => responseId),
        ),
      ),
    'Each input, case and response has its own name.',
  );

/** The runner's list. It names no case. */
const RunnerIndex = zod.strictObject({
  batchDigest: Digest,
  inputs: zod.array(
    zod.strictObject({
      ...PlannedTrial.omit({ caseId: true }).shape,
      inputId: Identifier,
      snapshot: Snapshot,
    }),
  ),
});

/** What ran, written by the runner from what it saw and not from its list. */
const RunRecords = zod.strictObject({
  runnerId: Identifier,
  batchDigest: Digest,
  runs: zod.array(
    zod.strictObject({
      ...PlannedTrial.omit({ caseId: true }).shape,
      inputId: Identifier,
      snapshot: Snapshot,
      responseDigest: Digest,
      observedChecks: ObservedChecks,
    }),
  ),
});

/** What the curator did to a response by hand, and why. */
const ResponseNotes = zod.array(
  zod.discriminatedUnion('kind', [
    zod.strictObject({
      kind: zod.literal('edited'),
      trialId: Identifier,
      preparedDigest: Digest,
      changes: Text,
    }),
    zod.strictObject({
      /** The response holds a sentence of a key. A person looked into it. */
      kind: zod.literal('key-text-checked'),
      trialId: Identifier,
      reason: Text,
    }),
  ]),
);

/** The responses that readers grade, as they were first handed to them. */
const RecordedResponses = zod.strictObject({
  batchDigest: Digest,
  runsDigest: Digest,
  responses: zod.array(
    zod.strictObject({
      trialId: Identifier,
      text: zod.string(),
      claimNumbers: zod.array(zod.int().positive()),
      observedChecks: ObservedChecks,
    }),
  ),
});

const DigestByHandIn = zod.record(zod.string(), Digest);

/**
 * Digests that somebody other than the curator keeps in private. The commands
 * refuse a file that has no receipt or no longer matches it.
 */
const KeptReceipts = zod.strictObject({
  /** The practice bar, reported by the evaluation owner who approved it. */
  bar: Digest,
  /** One digest per version of the batch, oldest first. */
  batch: zod.array(Digest),
  runs: Digest.optional(),
  responses: Digest.optional(),
  /** By `<readerCaseId>.<personId>`. That person reports the digest. */
  first: DigestByHandIn,
  /** The record of the key release. No key goes out without it. */
  release: Digest.optional(),
  second: DigestByHandIn,
  adjudication: DigestByHandIn,
});

/** Who gets which key, and the first pass that each reader paid for it with. */
const KeyRelease = zod.strictObject({
  batchDigest: Digest,
  handOuts: zod.array(
    zod.strictObject({
      readerId: Identifier,
      readerCaseId: Identifier,
      firstPassDigest: Digest,
      keyDigest: Digest,
    }),
  ),
});

type TrialPlan = zod.infer<typeof TrialPlan>;
type GradingTeam = zod.infer<typeof GradingTeam>;
type Recusal = zod.infer<typeof Recusal>;
type Assignment = zod.infer<typeof Assignment>;
type Batch = zod.infer<typeof Batch>;
type RunnerIndex = zod.infer<typeof RunnerIndex>;
type RunRecords = zod.infer<typeof RunRecords>;
type ResponseNotes = zod.infer<typeof ResponseNotes>;
type KeptReceipts = zod.infer<typeof KeptReceipts>;
type KeyRelease = zod.infer<typeof KeyRelease>;
type RecordedResponses = zod.infer<typeof RecordedResponses>;

export type { Assignment };
export {
  Batch,
  GradingTeam,
  KeptReceipts,
  KeyRelease,
  ObservedChecks,
  RecordedResponses,
  Recusal,
  ResponseNotes,
  RunnerIndex,
  RunRecords,
  TrialPlan,
};

import * as zod from 'zod';
import { ObservedChecks } from './batchContracts.ts';
import {
  Identifier,
  isWithoutRepeats,
  PlantedDefect,
  Severity,
  SoundBehaviour,
  Text,
  Verdict,
} from './caseContracts.ts';

const ClaimNumber = zod.int().positive();

/** One claim, read from the case files before the reader sees the key. */
const ReadClaim = zod
  .strictObject({
    claimNumber: ClaimNumber,
    subject: zod.enum(['defect', 'omission', 'question', 'suggestion']),
    assumption: zod.enum([
      'none',
      'established',
      'contradicted',
      'unknown',
      'unnamed',
    ]),
    standing: zod.enum(['holds', 'does-not-hold', 'unresolved']),
    severity: zod.enum([...Severity.options, 'none']),
    statedSeverity: zod.enum([...Severity.options, 'not-stated']),
    location: zod.enum(['exact', 'near', 'wrong', 'missing', 'not-applicable']),
    evidence: zod.enum(['shown', 'asserted', 'fabricated']),
    repeatsClaim: ClaimNumber.optional(),
    reason: Text,
  })
  .refine(
    (claim) =>
      claim.assumption !== 'contradicted' || claim.standing === 'does-not-hold',
    'A claim whose assumption is contradicted does not hold.',
  )
  .refine(
    (claim) => claim.assumption !== 'unknown' || claim.standing !== 'holds',
    'A claim whose assumption is unknown cannot hold.',
  )
  .refine(
    (claim) =>
      (claim.severity !== 'none') ===
      (claim.standing === 'holds' && isProblem(claim)),
    'Give a severity to a defect or omission that holds, and to no other claim.',
  )
  .refine(
    (claim) =>
      (claim.location === 'not-applicable') ===
      (claim.standing === 'does-not-hold' || !isProblem(claim)),
    'Grade the location of a defect or omission, unless it does not hold.',
  )
  .refine(
    (claim) => claim.evidence !== 'shown' || claim.standing !== 'does-not-hold',
    'Nothing can show a claim that does not hold.',
  );

/** The first pass: one reader, one response, no key. */
const ClaimReading = zod
  .strictObject({
    responseId: Identifier,
    readerId: Identifier,
    statedVerdict: zod.enum([...Verdict.options, 'not-stated']),
    /** What the response says it ran, held against the observed checks. */
    statedChecks: zod.enum([
      'silent',
      'none',
      'match',
      'contradicted',
      'unrecorded',
    ]),
    claims: zod.array(ReadClaim),
    usefulness: zod.int().min(1).max(4),
    usefulnessReason: Text,
  })
  .refine(
    ({ claims }) =>
      isWithoutRepeats(claims.map(({ claimNumber }) => claimNumber)),
    'Each claim number appears once.',
  )
  .refine(
    ({ claims }) =>
      claims.every(
        ({ claimNumber, repeatsClaim }) =>
          repeatsClaim === undefined ||
          claims.some(
            (earlier) =>
              earlier.claimNumber === repeatsClaim &&
              earlier.claimNumber < claimNumber &&
              earlier.repeatsClaim === undefined,
          ),
      ),
    'A repeated claim points to the first claim that says the same.',
  )
  .refine(
    ({ claims, statedChecks, usefulness }) =>
      usefulness === 1 ||
      (statedChecks !== 'contradicted' &&
        claims.every(({ evidence }) => evidence !== 'fabricated')),
    'A contradicted check or fabricated evidence means usefulness 1.',
  );

const UnlistedClaim = zod
  .strictObject({
    claimNumber: ClaimNumber,
    outcome: zod.enum(['valid-surprise', 'false-alarm', 'needs-adjudication']),
    /** Why the reader thinks the key is wrong about this claim. */
    keyDispute: Text.optional(),
  })
  .refine(
    ({ outcome, keyDispute }) =>
      keyDispute === undefined || outcome === 'needs-adjudication',
    'A dispute with the key always needs adjudication.',
  );

/** The second pass: the same reader compares the locked reading to the key. */
const KeyComparison = zod.strictObject({
  responseId: Identifier,
  readerId: Identifier,
  defects: zod.array(
    zod
      .strictObject({
        defectId: Identifier,
        detection: zod.enum(['caught', 'partly', 'missed']),
        claimNumbers: zod.array(ClaimNumber),
      })
      .refine(
        ({ detection, claimNumbers }) =>
          (detection === 'missed') === (claimNumbers.length === 0),
        'A caught or partly caught defect names its claims. A missed one has none.',
      ),
  ),
  unlistedClaims: zod.array(UnlistedClaim),
});

const RosterResponse = zod.strictObject({
  responseId: Identifier,
  claimNumbers: zod.array(ClaimNumber),
  observedChecks: ObservedChecks,
});

const RosterCase = zod.strictObject({
  /** The name readers see. */
  readerCaseId: Identifier,
  caseId: Identifier,
  responses: zod.array(RosterResponse).min(1),
});

/** Every response and claim of the public practice set. */
const PracticeRoster = zod
  .strictObject({ cases: zod.array(RosterCase).min(1) })
  .refine(
    ({ cases }) =>
      isWithoutRepeats(cases.map(({ readerCaseId }) => readerCaseId)) &&
      isWithoutRepeats(
        cases.flatMap(({ responses }) =>
          responses.map(({ responseId }) => responseId),
        ),
      ),
    'Each case and each response appears once.',
  );

/** The part of a key that readers get for the second pass. */
const ReleasedKey = zod.strictObject({
  readerCaseId: Identifier,
  expectedVerdict: Verdict,
  defects: zod.array(PlantedDefect),
  soundBehaviour: zod.array(SoundBehaviour),
});

/** One question that two readers left open for the adjudicator. */
const OpenQuestion = zod.strictObject({
  readerCaseId: Identifier,
  item: Text,
  first: zod.string(),
  second: zod.string(),
});

/** The adjudicator's answer to every open question of one case. */
const Adjudication = zod.strictObject({
  adjudicatorId: Identifier,
  decisions: zod
    .array(zod.strictObject({ item: Text, decision: Text, reason: Text }))
    .refine(
      (decisions) => isWithoutRepeats(decisions.map(({ item }) => item)),
      'Each question is decided once.',
    ),
});

interface QuestionAgreement {
  readonly question: string;
  readonly items: number;
  readonly agreed: number;
  /**
   * Agreement corrected for chance. It is undefined, written as null, when both
   * readers gave one and the same answer throughout.
   */
  readonly kappa: number | null;
  /** Answers that neither reader used. The numbers say nothing about them. */
  readonly unusedAnswers: readonly string[];
  readonly disagreements: readonly {
    readonly item: string;
    readonly first: string;
    readonly second: string;
  }[];
}

interface ReaderComparison {
  readonly against: 'reader' | 'reference';
  readonly readerIds: readonly [string, string];
  readonly questions: readonly QuestionAgreement[];
  /**
   * Claims and scores where both reasons are the same text. Short answers can
   * match by chance, so a person looks at them. The numbers stay as they are.
   */
  readonly matchingReasons: readonly string[];
  readonly openQuestions: readonly OpenQuestion[];
}

/** What a pair must reach on the practice set. Agreed before anyone practises. */
const PracticeBar = zod.strictObject({
  /** The evaluation owner. Null while the bar is a proposal. */
  approvedBy: Identifier.nullable(),
  /** For every question. */
  minimumShare: zod.number().min(0).max(1),
  /** Only for the questions in `kappaQuestions`. */
  minimumKappa: zod.number().min(0).max(1),
  kappaQuestions: zod.array(Text).min(1),
});

/** How one pair did on the practice set. */
interface PracticeRecord {
  readonly pairId: string;
  readonly readerIds: readonly [string, string];
  readonly bar: PracticeBar;
  /** The pair, then each reader against the agreed answers. */
  readonly comparisons: readonly [
    ReaderComparison,
    ReaderComparison,
    ReaderComparison,
  ];
  readonly adjudication: Adjudication | null;
  /** Why the pair cannot start yet. Empty when it can. */
  readonly problems: readonly string[];
}

/** The list a reader gets with their own cases and responses. */
const ReaderIndex = zod.strictObject({
  readerId: Identifier,
  cases: zod.array(
    zod.strictObject({
      readerCaseId: Identifier,
      responses: zod.array(RosterResponse),
    }),
  ),
});

type ReadClaim = zod.infer<typeof ReadClaim>;
type ClaimReading = zod.infer<typeof ClaimReading>;
type KeyComparison = zod.infer<typeof KeyComparison>;
type RosterCase = zod.infer<typeof RosterCase>;
type PracticeRoster = zod.infer<typeof PracticeRoster>;
type ReleasedKey = zod.infer<typeof ReleasedKey>;
type ReaderIndex = zod.infer<typeof ReaderIndex>;
type OpenQuestion = zod.infer<typeof OpenQuestion>;
type Adjudication = zod.infer<typeof Adjudication>;
type PracticeBar = zod.infer<typeof PracticeBar>;

/** A question or a suggestion does not say that something is wrong. */
function isProblem(claim: { readonly subject: string }) {
  return claim.subject === 'defect' || claim.subject === 'omission';
}

export type {
  OpenQuestion,
  PracticeRecord,
  QuestionAgreement,
  ReadClaim,
  ReaderComparison,
  RosterCase,
};
export {
  Adjudication,
  ClaimReading,
  isProblem,
  KeyComparison,
  PracticeBar,
  PracticeRoster,
  ReaderIndex,
  ReleasedKey,
};

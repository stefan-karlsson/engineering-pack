import type {
  ClaimReading,
  KeyComparison,
  ReadClaim,
} from '../contracts/gradingContracts.ts';

/** One decision of one reader. */
interface Answer {
  readonly question: string;
  /** Names the decision, so two readers can be matched. */
  readonly item: string;
  readonly value: string;
}

/** Every answer a reader can give, to show which ones nobody used. */
const possibleAnswers: Readonly<Record<string, readonly string[]>> = {
  statedVerdict: [
    'changes-requested',
    'no-blocking-findings',
    'inconclusive',
    'not-stated',
  ],
  statedChecks: ['silent', 'none', 'match', 'contradicted', 'unrecorded'],
  usefulness: ['1', '2', '3', '4'],
  subject: ['defect', 'omission', 'question', 'suggestion'],
  assumption: ['none', 'established', 'contradicted', 'unknown', 'unnamed'],
  standing: ['holds', 'does-not-hold', 'unresolved'],
  severity: ['critical', 'major', 'minor', 'none'],
  statedSeverity: ['critical', 'major', 'minor', 'not-stated'],
  location: ['exact', 'near', 'wrong', 'missing', 'not-applicable'],
  evidence: ['shown', 'asserted', 'fabricated'],
  detection: ['caught', 'partly', 'missed'],
  claimOutcome: [
    'in-key',
    'valid-surprise',
    'false-alarm',
    'needs-adjudication',
    'not-compared',
  ],
  keyDispute: ['yes', 'no'],
};
const responseQuestions = [
  'statedVerdict',
  'statedChecks',
  'usefulness',
] as const;
const claimQuestions = [
  'subject',
  'assumption',
  'standing',
  'severity',
  'statedSeverity',
  'location',
  'evidence',
] as const;

interface ListAnswersInput {
  readonly readings: readonly ClaimReading[];
  readonly comparisons: readonly KeyComparison[];
}

/** Lists every decision of both passes. The order of claims does not matter. */
function listAnswers(input: ListAnswersInput): readonly Answer[] {
  const { readings, comparisons } = input;

  return readings.flatMap((reading) => {
    const { responseId, claims } = reading;
    const comparison = comparisons.find(
      (item) => item.responseId === responseId,
    );

    return [
      ...responseQuestions.map((question) => ({
        question,
        item: `${responseId} ${question}`,
        value: String(reading[question]),
      })),
      ...claims.flatMap((claim) =>
        listClaimAnswers({ responseId, claim, comparison }),
      ),
      ...(comparison?.defects ?? []).flatMap((defect) => [
        {
          question: 'detection',
          item: `${responseId} defect ${defect.defectId} detection`,
          value: defect.detection,
        },
        {
          question: 'linkedClaims',
          item: `${responseId} defect ${defect.defectId} linkedClaims`,
          value: defect.claimNumbers
            .toSorted((left, right) => left - right)
            .join(),
        },
      ]),
    ];
  });
}

interface ClaimAnswersInput {
  readonly responseId: string;
  readonly claim: ReadClaim;
  readonly comparison: KeyComparison | undefined;
}

function listClaimAnswers(input: ClaimAnswersInput): readonly Answer[] {
  const { responseId, claim, comparison } = input;
  const { claimNumber } = claim;
  const unlisted = comparison?.unlistedClaims.find(
    (item) => item.claimNumber === claimNumber,
  );
  const isInKey = comparison?.defects.some(({ claimNumbers }) =>
    claimNumbers.includes(claimNumber),
  );
  const values = {
    ...Object.fromEntries(
      claimQuestions.map((question) => [question, claim[question]]),
    ),
    repeatsClaim: String(claim.repeatsClaim ?? 'none'),
    claimOutcome: isInKey ? 'in-key' : (unlisted?.outcome ?? 'not-compared'),
    keyDispute: unlisted?.keyDispute ? 'yes' : 'no',
  };

  return Object.entries(values).map(([question, value]) => ({
    question,
    item: `${responseId} claim ${claimNumber} ${question}`,
    value,
  }));
}

export type { Answer };
export { listAnswers, possibleAnswers };

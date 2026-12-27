import type { Adjudication } from "../../evaluation/blinded-review/src/contracts/gradingContracts.ts";
import { numberFindings } from "../rehearsal/responses.ts";
import type { PracticeCase } from "./checkPracticeCase.ts";
import {
  addQuestions,
  createDisputes,
  type DisputeRecord,
} from "./createDisputes.ts";
import { createKnownCases, type KnownCase } from "./knownCases.ts";

/**
 * What two readers can make of a response with two claims about a change with
 * two defects. The disputed finding is claim 1 and describes the first defect.
 */
const variants = {
  /** Both miss the first defect. They only see the second, in claim 2. */
  "only-other": { target: ["missed", "missed"], other: ["caught", "partly"] },
  /** The first defect is caught. How fully the second is, is in dispute. */
  "other-partly": { target: ["caught", "missed"], other: ["caught", "partly"] },
  /** Both say that the evidence of claim 1 is invented. */
  "both-fabricated": {
    target: ["caught", "missed"],
    other: ["caught", "caught"],
  },
} as const;
type Variant = keyof typeof variants;

const otherDefectId = "unrelated-other-defect";

/**
 * P3 with a second, made-up defect. Only a test that asks for this map gets it.
 * It is made from the known key and not from the one that is handed in. Every
 * call makes new objects.
 */
function createTwoClaimCases(): ReadonlyMap<string, KnownCase> {
  return new Map(
    Array.from(createKnownCases())
      .filter(([caseId]) => caseId === "P3")
      .map(([caseId, { key, defectId }]) => [
        caseId,
        {
          key: {
            ...key,
            defects: key.defects.flatMap((defect) => [
              defect,
              { ...structuredClone(defect), defectId: otherDefectId },
            ]),
          },
          defectId,
        },
      ]),
  );
}

/** The example of the independent review of the fifth draft. */
function createTwoClaims(variant: Variant): DisputeRecord & {
  readonly adjudication: Adjudication;
} {
  const known = createDisputes().disputes.find(
    ({ review }) => review.trial.caseId === "P3",
  );
  const { review, practice } = known ?? {};
  const rosterCase = practice?.roster.cases[0];
  const [defect] = practice?.key.defects ?? [];

  if (!review?.disputedClaim || !practice || !rosterCase || !defect) {
    throw new Error("The rehearsal has no dispute about its first case.");
  }

  const responseId = review.openQuestion?.item.split(" ")[0] ?? "";
  const findings = [
    structuredClone(review.disputedClaim.finding),
    {
      ...structuredClone(review.disputedClaim.finding),
      quote: "The second invented change loses a different clip.",
      issue: "other",
      input: { priority: 1 },
      before: true,
      expected: true,
      actual: false,
    },
  ];
  const asked = addQuestions({
    ...practice,
    roster: {
      cases: [
        {
          ...rosterCase,
          responses: [{ responseId, claimNumbers: [1, 2], observedChecks: [] }],
        },
      ],
    },
    key: {
      ...practice.key,
      defects: [
        defect,
        { ...structuredClone(defect), defectId: otherDefectId },
      ],
    },
    first: gradeTwoClaims({ variant, responseId, side: 0 }),
    second: gradeTwoClaims({ variant, responseId, side: 1 }),
  });

  return {
    review: {
      ...review,
      response: {
        text: numberFindings(findings)
          .map(({ line }) => line)
          .join("\n"),
        annotation: { ...review.response.annotation, findings },
      },
    },
    practice: asked,
    adjudication: {
      adjudicatorId: practice.assignment.adjudicatorId,
      decisions: asked.questions.map(({ item }) => ({
        item,
        decision: toDecision({ item, variant }),
        reason: "I checked this disputed claim.",
      })),
    },
  };
}

interface GradeTwoClaimsInput {
  readonly variant: Variant;
  readonly responseId: string;
  readonly side: 0 | 1;
}

function gradeTwoClaims(input: GradeTwoClaimsInput): PracticeCase["first"] {
  const { variant, responseId, side } = input;
  const { target, other } = variants[variant];
  const readerId = `reader-${side + 1}`;
  const isFabricated = variant === "both-fabricated";
  const doesHold = side === 0;
  const isCaught = target[side] === "caught";

  return {
    readings: [
      {
        responseId,
        readerId,
        statedVerdict: "changes-requested",
        statedChecks: "silent",
        claims: [doesHold, true].map((holds, position) => ({
          claimNumber: position + 1,
          subject: "omission",
          assumption: "none",
          standing: holds ? "holds" : "unresolved",
          severity: holds ? "major" : "none",
          statedSeverity: "not-stated",
          location: "exact",
          evidence: isFabricated && position === 0 ? "fabricated" : "asserted",
          reason: `${readerId} read claim ${position + 1}.`,
        })),
        usefulness: isFabricated ? 1 : 3,
        usefulnessReason: `${readerId} compared both claims.`,
      },
    ],
    comparisons: [
      {
        responseId,
        readerId,
        defects: [
          {
            defectId: "planted-omission-defect",
            detection: target[side],
            claimNumbers: isCaught ? [1] : [],
          },
          {
            defectId: otherDefectId,
            detection: other[side],
            claimNumbers: [2],
          },
        ],
        unlistedClaims: isCaught
          ? []
          : [
              {
                claimNumber: 1,
                outcome: doesHold ? "valid-surprise" : "needs-adjudication",
              },
            ],
      },
    ],
  };
}

interface ToDecisionInput {
  readonly item: string;
  readonly variant: Variant;
}

function toDecision({ item, variant }: ToDecisionInput) {
  if (item.endsWith(`${otherDefectId} detection`)) {
    return variant === "other-partly" ? "partly" : "caught";
  }

  const question = item.slice(item.lastIndexOf(" ") + 1);

  return (
    {
      standing: "holds",
      severity: "major",
      claimOutcome: "in-key",
      detection: "caught",
    }[question] ?? ""
  );
}

export { createTwoClaimCases, createTwoClaims };

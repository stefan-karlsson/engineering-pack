import { isDeepStrictEqual } from "node:util";
import * as zod from "zod";
import { Identifier } from "../../evaluation/blinded-review/src/contracts/caseContracts.ts";
import {
  ClaimReading,
  KeyComparison,
  PracticeRoster,
  ReleasedKey,
} from "../../evaluation/blinded-review/src/contracts/gradingContracts.ts";
import { compareReaders } from "../../evaluation/blinded-review/src/grading/compareReaders.ts";
import { type Withheld, withhold } from "./withhold.ts";

const GradedSet = zod.strictObject({
  readings: zod.array(ClaimReading),
  comparisons: zod.array(KeyComparison),
});

/** Everything that practice has about one case when its adjudicator starts. */
const PracticeCase = zod.strictObject({
  /** The one case, with every response in it. */
  roster: PracticeRoster,
  key: ReleasedKey,
  /** Who should do the work. It does not come from the work itself. */
  assignment: zod.strictObject({
    readerIds: zod.tuple([Identifier, Identifier]),
    adjudicatorId: Identifier,
  }),
  first: GradedSet,
  second: GradedSet,
  /** What the adjudicator was asked. */
  questions: zod.array(
    zod.strictObject({
      readerCaseId: Identifier,
      item: zod.string(),
      first: zod.string(),
      second: zod.string(),
    }),
  ),
});
type PracticeCase = zod.infer<typeof PracticeCase>;
type Question = PracticeCase["questions"][number];

interface CheckedCase extends Omit<PracticeCase, "roster"> {
  readonly kind: "checked";
  readonly rosterCase: PracticeCase["roster"]["cases"][number];
}

/**
 * Lets the practice package check both gradings against the case and the key,
 * and makes the open questions again. Other questions than those are refused.
 */
function checkPracticeCase(input: PracticeCase): CheckedCase | Withheld {
  const parsed = PracticeCase.safeParse(input);

  if (!parsed.success) {
    const [issue] = parsed.error.issues;

    return withhold(
      "unsupported",
      `This is not a practice case. ${issue?.path.join(".")}: ${issue?.message}`,
    );
  }

  const { roster, ...practice } = parsed.data;
  const { key, assignment, first, second } = practice;
  const [rosterCase, ...more] = roster.cases;

  if (!rosterCase || more.length > 0) {
    return withhold("unsupported", "Give one case at a time.");
  }

  const { readerIds, adjudicatorId } = assignment;
  const authors = [first, second].map((set) => set.readings[0]?.readerId);

  if (
    new Set([...readerIds, adjudicatorId]).size !== 3 ||
    !isDeepStrictEqual(authors, readerIds) ||
    key.readerCaseId !== rosterCase.readerCaseId
  ) {
    return withhold(
      "other-identity",
      "The people or the key do not belong to this case.",
    );
  }

  try {
    const { openQuestions } = compareReaders({
      against: "reader",
      cases: [rosterCase],
      keys: new Map([[rosterCase.caseId, key]]),
      first,
      second,
    });

    return isDeepStrictEqual(
      toSortedQuestions(openQuestions),
      toSortedQuestions(practice.questions),
    )
      ? { kind: "checked", rosterCase, ...practice }
      : withhold(
          "unsupported",
          "These are not the questions that the two gradings leave open.",
        );
  } catch (error) {
    return withhold(
      "unsupported",
      error instanceof Error ? error.message : String(error),
    );
  }
}

function toSortedQuestions(questions: readonly Question[]) {
  return questions.toSorted((left, right) =>
    left.item.localeCompare(right.item),
  );
}

export type { CheckedCase, PracticeCase };
export { checkPracticeCase };

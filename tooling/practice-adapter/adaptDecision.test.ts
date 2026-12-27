import assert from "node:assert/strict";
import { test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import { checkAdjudication } from "../../evaluation/blinded-review/src/grading/checkAdjudication.ts";
import { gradePairs } from "../rehearsal/grading.ts";
import { runRehearsal } from "../rehearsal/rehearsal.ts";
import { type Finding, numberFindings } from "../rehearsal/responses.ts";
import {
  createAdapter,
  toPracticeDecision,
  toRehearsalDecision,
} from "./adaptDecision.ts";
import { addQuestions, createDisputes, settleCase } from "./createDisputes.ts";
import { createTwoClaimCases, createTwoClaims } from "./createTwoClaims.ts";
import type { RehearsalReview } from "./findDispute.ts";
import { createKnownCases, type KnownCase } from "./knownCases.ts";

const { pairs, practices, disputes } = createDisputes();
const records = disputes.map((dispute) => ({
  ...dispute,
  adjudication: settleCase(dispute),
}));
type DisputeRecord = (typeof records)[number];

const targetId = "planted-omission-defect";

function toAddress({ review }: Pick<DisputeRecord, "review">) {
  return review.openQuestion?.item ?? "";
}

function toResponseId(record: Pick<DisputeRecord, "review">) {
  return toAddress(record).slice(0, toAddress(record).indexOf(" "));
}

const ordinary = { toPracticeDecision, toRehearsalDecision };
/** Knows the made-up case with two claims, and nothing else. */
const twoClaims = createAdapter(createTwoClaimCases());

/** The result of both directions, as one word each. */
function toWords(record: DisputeRecord, adapter = ordinary) {
  return [
    adapter.toPracticeDecision(record),
    adapter.toRehearsalDecision(record),
  ].map((result) =>
    result.kind === "withheld"
      ? result.reason
      : (result.adjudication.decisions[0]?.decision ?? ""),
  );
}

/** Gives other answers to the questions about the disputed claim. */
function decide(
  record: DisputeRecord,
  changes: Readonly<Record<string, string>>,
): DisputeRecord {
  const { adjudication, review } = record;

  return {
    ...record,
    // The scripted decision would be a second opinion.
    review: { ...review, adjudication: null },
    adjudication: {
      ...adjudication,
      decisions: adjudication.decisions.map((given) => {
        const { item } = given;
        const question = item.slice(item.lastIndexOf(" ") + 1);

        return {
          ...given,
          decision:
            (item.startsWith(`${toResponseId(record)} `) &&
              changes[question]) ||
            given.decision,
        };
      }),
    },
  };
}

type GradedSet = DisputeRecord["practice"]["first"];

/** Changes what each reader wrote about the response, and asks again. */
function regrade(
  record: DisputeRecord,
  change: (graded: {
    readonly reading: GradedSet["readings"][number];
    readonly comparison: GradedSet["comparisons"][number];
    readonly side: number;
  }) => void,
): DisputeRecord {
  const practice = structuredClone(record.practice);

  for (const [side, set] of [practice.first, practice.second].entries()) {
    const isSame = (item: { readonly responseId: string }) =>
      item.responseId === toResponseId(record);
    const reading = set.readings.find(isSame);
    const comparison = set.comparisons.find(isSame);
    assert.ok(reading && comparison);
    change({ reading, comparison, side });
  }
  const asked = addQuestions(practice);

  return {
    ...record,
    practice: asked,
    adjudication: settleCase({ review: record.review, practice: asked }),
  };
}

/** What the sealed scorer says about a decision on the defective side. */
function score(
  record: Pick<DisputeRecord, "review">,
  adjudication: RehearsalReview["adjudication"],
) {
  const pair = pairs.find(({ defective, clean }) =>
    [defective, clean].some(
      ({ trial }) => trial.trialId === record.review.trial.trialId,
    ),
  );
  assert.ok(pair);
  const side = pair.defective.trial.trialId === record.review.trial.trialId;
  const review = { ...record.review, adjudication };
  const [graded] = gradePairs([
    { ...pair, ...(side ? { defective: review } : { clean: review }) },
  ]);
  assert.ok(graded);
  const { defective, clean } = graded.grade.adjudicationLinks;

  return { link: side ? defective : clean, hasCredit: graded.hasCredit };
}

test("24 of the 92 practice answers come from the rehearsal, and 68 do not", () => {
  const asked = practices.flatMap(({ questions }) => questions);
  const seen = records.map((record) => {
    const { review, practice } = record;
    const given = review.adjudication?.decisions[0];
    const result = toPracticeDecision(record);
    assert.ok(given && result.kind === "carried");
    const { adjudication, leftOut } = result;

    assert.deepEqual(adjudication, {
      adjudicatorId: practice.assignment.adjudicatorId,
      decisions: [
        {
          item: `${toAddress(record)} standing`,
          decision: given.decision === "confirmed" ? "holds" : "does-not-hold",
          reason: given.reason,
        },
      ],
    });
    assert.throws(
      () =>
        checkAdjudication({
          adjudicatorId: adjudication.adjudicatorId,
          openQuestions: practice.questions.filter(({ item }) =>
            item.startsWith(`${toResponseId(record)} `),
          ),
          adjudication,
        }),
      /Every open question needs one decision/,
      "practice still needs its own answers",
    );

    return {
      decision: given.decision,
      item: `${toAddress(record)} standing`,
      leftOut,
    };
  });
  const list = (decision: string) =>
    seen
      .filter((item) => item.decision === decision)
      .flatMap(({ leftOut }) => leftOut)
      .map((item) => item.slice(item.lastIndexOf(" ") + 1));
  const count = (questions: readonly string[]) =>
    Object.fromEntries(
      Array.from(
        Map.groupBy(questions, (question) => question),
        ([question, all]) => [question, all.length],
      ),
    );

  assert.deepEqual(count(list("confirmed")), {
    severity: 20,
    claimOutcome: 20,
    detection: 20,
  });
  assert.deepEqual(count(list("rejected")), { severity: 4, claimOutcome: 4 });
  assert.equal(asked.length, 92);
  assert.deepEqual(
    seen.flatMap(({ item, leftOut }) => [item, ...leftOut]).toSorted(),
    asked.map(({ item }) => item).toSorted(),
  );
});

test("a decision that goes to practice and back is the same", () => {
  for (const record of records) {
    const there = toPracticeDecision(record);
    assert.ok(there.kind === "carried");
    const [carried] = there.adjudication.decisions;
    const back = toRehearsalDecision({
      ...record,
      adjudication: {
        adjudicatorId: there.adjudication.adjudicatorId,
        decisions: record.adjudication.decisions.map((given) =>
          carried && given.item === carried.item ? carried : given,
        ),
      },
    });
    assert.ok(back.kind === "carried");

    assert.deepEqual(back.adjudication, record.review.adjudication);
  }
});

test("24 practice decisions leave every score of the rehearsal the same", () => {
  let carried = 0;
  const adapt = (review: RehearsalReview): RehearsalReview => {
    const record = records.find(
      (item) => item.review.trial.trialId === review.trial.trialId,
    );

    if (!record) {
      return review;
    }

    const result = toRehearsalDecision(record);
    assert.ok(result.kind === "carried");
    carried += 1;

    return { ...review, adjudication: result.adjudication };
  };
  const adapted = pairs.map((pair) => ({
    ...pair,
    defective: adapt(pair.defective),
    clean: adapt(pair.clean),
  }));

  assert.equal(carried, 24);
  assert.deepEqual(gradePairs(adapted), runRehearsal().report.pairGrades);
});

test("only the defect of the finding counts when a response has two claims", () => {
  for (const [variant, words] of [
    ["only-other", ["ambiguous", "ambiguous"]],
    ["other-partly", ["holds", "confirmed"]],
    ["both-fabricated", ["unsupported", "unsupported"]],
  ] as const) {
    const record = createTwoClaims(variant);
    checkAdjudication({
      adjudicatorId: record.practice.assignment.adjudicatorId,
      openQuestions: record.practice.questions,
      adjudication: record.adjudication,
    });

    assert.deepEqual(toWords(record, twoClaims), words, variant);
    assert.deepEqual(
      [
        toWords(record),
        toWords({ ...record, ...{ knownCases: createTwoClaimCases() } }),
      ],
      [
        ["other-identity", "other-identity"],
        ["other-identity", "other-identity"],
      ],
      "an ordinary call knows only the two cases of the rehearsal",
    );
  }
});

test("a detection of another defect gives no credit", () => {
  for (const record of records.filter(
    ({ practice }) => practice.key.defects.length > 0,
  )) {
    const rename = <Value>(value: Value): Value =>
      JSON.parse(
        JSON.stringify(value).replaceAll(targetId, "unrelated-other-defect"),
      );
    const { practice, adjudication } = record;

    for (const [changed, words] of [
      [
        {
          practice: { ...practice, questions: rename(practice.questions) },
          adjudication: rename(adjudication),
        },
        ["unsupported", "unsupported"],
      ],
      [{ adjudication: rename(adjudication) }, ["holds", "unsupported"]],
      [
        { practice: rename(practice), adjudication: rename(adjudication) },
        ["other-identity", "other-identity"],
      ],
    ] as const) {
      assert.deepEqual(toWords({ ...record, ...changed }), words);
    }
  }
});

test("a claim that readers tie to other claims or defects is withheld", () => {
  const record = createTwoClaims("other-partly");

  for (const [reader, targetClaims, otherClaims] of [
    [1, [2], []],
    [0, [1, 2], []],
    [0, [2], [1]],
    [0, [], [1, 2]],
  ] as const) {
    const changed = regrade(record, ({ comparison, side }) => {
      if (side !== reader) {
        return;
      }
      comparison.defects = [
        { defectId: targetId, claimNumbers: [...targetClaims] },
        { defectId: "unrelated-other-defect", claimNumbers: [...otherClaims] },
      ].map((defect) => ({
        ...defect,
        detection: defect.claimNumbers.length > 0 ? "caught" : "missed",
      }));
    });

    assert.deepEqual(
      toWords(changed, twoClaims),
      ["ambiguous", "ambiguous"],
      [reader, targetClaims, otherClaims].join(" "),
    );
  }
});

test("answers that contradict each other are withheld", () => {
  for (const record of records) {
    const isTrue = record.review.trial.caseId === "P3";

    for (const changes of isTrue
      ? [
          { severity: "none" },
          { standing: "does-not-hold" },
          { standing: "does-not-hold", severity: "none" },
          {
            standing: "does-not-hold",
            severity: "none",
            claimOutcome: "false-alarm",
          },
          { claimOutcome: "false-alarm" },
          { claimOutcome: "valid-surprise" },
          { detection: "missed" },
          { detection: "partly" },
        ]
      : [
          { severity: "major" },
          { standing: "holds" },
          { standing: "holds", severity: "major" },
          { standing: "holds", severity: "major", claimOutcome: "in-key" },
          {
            standing: "holds",
            severity: "major",
            claimOutcome: "valid-surprise",
          },
          { claimOutcome: "in-key" },
        ]) {
      assert.equal(
        toWords(decide(record, changes))[1],
        "ambiguous",
        JSON.stringify(changes),
      );
    }
  }
});

test("a true claim that practice rejects as a whole is still carried", () => {
  for (const record of records.filter(
    ({ review }) => review.trial.caseId === "P3",
  )) {
    const rejected = decide(record, {
      standing: "does-not-hold",
      severity: "none",
      claimOutcome: "false-alarm",
      detection: "missed",
    });
    assert.equal(toWords(rejected)[1], "rejected");

    assert.equal(
      toWords({ ...rejected, review: record.review })[1],
      "ambiguous",
      "the rehearsal already says confirmed",
    );
  }
});

test("a question that nobody could settle is withheld", () => {
  for (const record of records) {
    const { review } = record;
    const { adjudication } = review;
    assert.ok(adjudication);
    const undecidable = {
      ...adjudication,
      decisions: adjudication.decisions.map((given) => ({
        ...given,
        decision: "undecidable" as const,
      })),
    };

    for (const changes of [
      { standing: "unresolved" },
      { claimOutcome: "unsettled" },
      { standing: "unresolved", claimOutcome: "unsettled", severity: "none" },
    ]) {
      assert.equal(
        toWords(decide(record, changes))[1],
        "insufficient-evidence",
      );
    }
    assert.deepEqual(
      toWords({ ...record, review: { ...review, adjudication: undecidable } }),
      ["insufficient-evidence", "ambiguous"],
    );
    assert.equal(
      toWords({ ...record, review: { ...review, adjudication: null } })[0],
      "unsupported",
    );
  }
});

test("invented evidence and contradicted checks are withheld, agreed or not", () => {
  for (const record of records) {
    for (const [readers, question] of [
      [[0, 1], "evidence"],
      [[1], "evidence"],
      [[0, 1], "statedChecks"],
      [[1], "statedChecks"],
    ] as const) {
      const value = question === "evidence" ? "fabricated" : "contradicted";
      const changed = regrade(record, ({ reading, side }) => {
        const [claim] = reading.claims;
        assert.ok(claim);

        if (!readers.some((reader) => reader === side)) {
          return;
        }
        reading.usefulness = 1;

        if (question === "evidence") {
          claim.evidence = "fabricated";
        } else {
          reading.statedChecks = "contradicted";
        }
      });
      const isAsked = changed.practice.questions.some(({ item }) =>
        item.endsWith(question),
      );
      assert.equal(
        isAsked,
        readers.length === 1,
        "agreed answers are not asked",
      );

      assert.deepEqual(
        [
          toWords(changed)[0],
          toWords(
            isAsked ? decide(changed, { [question]: value }) : changed,
          )[1],
        ],
        ["unsupported", "unsupported"],
        question,
      );
    }
  }
});

test("only the questions that the gradings leave open are accepted", () => {
  for (const [position, record] of records.entries()) {
    const { practice, adjudication } = record;
    const { questions } = practice;
    const [question] = questions;
    const [given] = adjudication.decisions;
    assert.ok(question && given);
    const unknown = { ...question, item: `${toAddress(record)} mystery` };
    const other = practices.find(
      ({ key }) => key.readerCaseId !== practice.key.readerCaseId,
    );
    assert.ok(other);

    for (const [asked, decisions] of [
      [[...questions, question], adjudication.decisions],
      [
        [...questions, unknown],
        [...adjudication.decisions, { ...given, item: unknown.item }],
      ],
      [questions.slice(1), adjudication.decisions.slice(1)],
      [[], []],
      [
        questions.with(position % questions.length, {
          ...question,
          first: "another answer",
        }),
        adjudication.decisions,
      ],
      [other.questions, adjudication.decisions],
    ] as const) {
      assert.deepEqual(
        toWords({
          ...record,
          practice: { ...practice, questions: [...asked] },
          adjudication: { ...adjudication, decisions: [...decisions] },
        }),
        ["unsupported", "unsupported"],
      );
    }

    for (const decisions of [
      adjudication.decisions.slice(1),
      [...adjudication.decisions, given],
      adjudication.decisions.map((item) => ({ ...item, decision: "maybe" })),
    ]) {
      assert.deepEqual(
        toWords({ ...record, adjudication: { ...adjudication, decisions } })[1],
        "unsupported",
      );
    }
  }
});

test("a rehearsal question that the scorer refuses is withheld", () => {
  for (const record of records) {
    const { review } = record;
    const { openQuestion } = review;
    assert.ok(openQuestion);

    for (const sides of [
      { second: openQuestion.first },
      { first: "" },
      { second: " \u001c\u0085 " },
    ]) {
      const changed: DisputeRecord = {
        ...record,
        review: { ...review, openQuestion: { ...openQuestion, ...sides } },
      };

      assert.deepEqual(toWords(changed), ["unsupported", "unsupported"]);
    }
  }
  const [record] = records;
  assert.ok(record?.review.openQuestion);
  const { review } = record;
  const { first } = record.review.openQuestion;
  assert.equal(
    score(
      {
        ...record,
        review: {
          ...review,
          openQuestion: { ...record.review.openQuestion, second: first },
        },
      },
      review.adjudication,
    ).link,
    "invalid",
  );
});

test("a reason counts as many characters as the scorer counts", () => {
  const [record] = records;
  assert.ok(record);
  const { review, adjudication } = record;
  assert.ok(review.adjudication);
  const scripted = review.adjudication;

  for (const [reason, isCarried] of [
    ["𐐀".repeat(6), false],
    ["𐐀".repeat(11), false],
    ["𐐀".repeat(12), true],
    ["é".repeat(12), true],
    ["elevenchars", false],
    ["twelve chars", true],
    [`  elevenchars${" ".repeat(9)}`, false],
    [`elevenchars${"\u001c".repeat(3)}`, false],
    [`elevenchars${"\u0085".repeat(3)}`, false],
  ] as const) {
    const changed: DisputeRecord = {
      ...record,
      review: {
        ...review,
        adjudication: {
          ...scripted,
          decisions: scripted.decisions.map((given) => ({ ...given, reason })),
        },
      },
      adjudication: {
        ...adjudication,
        decisions: adjudication.decisions.map((given) => ({
          ...given,
          reason,
        })),
      },
    };
    assert.deepEqual(
      toWords(changed),
      isCarried
        ? ["holds", "confirmed"]
        : ["insufficient-evidence", "insufficient-evidence"],
      JSON.stringify(reason),
    );
    assert.equal(
      score(record, changed.review.adjudication).link,
      isCarried ? "linked" : "invalid",
      JSON.stringify(reason),
    );
  }
});

test("characters that only the adapter trims make a reason too short", () => {
  const [record] = records;
  assert.ok(record);
  const { review, adjudication } = record;
  const { adjudication: given } = review;
  assert.ok(given);

  for (const edge of ["\ufeff", "\u0001"]) {
    const reason = `${edge}elevenchars`;
    const scripted: RehearsalReview["adjudication"] = {
      ...given,
      decisions: given.decisions.map((item) => ({ ...item, reason })),
    };

    assert.equal(score(record, scripted).link, "linked");
    assert.deepEqual(
      toWords({
        ...record,
        review: { ...review, adjudication: scripted },
        adjudication: {
          ...adjudication,
          decisions: adjudication.decisions.map((item) => ({
            ...item,
            reason,
          })),
        },
      }),
      ["insufficient-evidence", "insufficient-evidence"],
      JSON.stringify(edge),
    );
  }
});

test("only the assigned people can grade and decide", () => {
  for (const record of records) {
    const { review, practice, adjudication } = record;
    const { assignment, first, second } = practice;
    const { adjudication: scripted } = review;
    assert.ok(scripted);
    const stranger = "unassigned-judge";

    assert.equal(
      toWords({
        ...record,
        adjudication: { ...adjudication, adjudicatorId: stranger },
      })[1],
      "other-identity",
    );
    assert.deepEqual(
      toWords({
        ...record,
        review: {
          ...review,
          adjudication: { ...scripted, adjudicatorId: stranger },
        },
      }),
      ["other-identity", "other-identity"],
      "also when both sides say the same",
    );

    const readerId = assignment.readerIds[0];
    assert.deepEqual(
      toWords({
        review: {
          ...review,
          adjudication: { ...scripted, adjudicatorId: readerId },
        },
        practice: {
          ...practice,
          assignment: { ...assignment, adjudicatorId: readerId },
        },
        adjudication: { ...adjudication, adjudicatorId: readerId },
      }),
      ["other-identity", "other-identity"],
      "a reader cannot settle their own dispute",
    );

    for (const changed of [
      { assignment: { ...assignment, adjudicatorId: stranger } },
      { assignment: { ...assignment, adjudicatorId: "reader-1" } },
      {
        assignment: {
          ...assignment,
          readerIds: ["reader-1", "reader-3"] as [string, string],
        },
      },
      { first: second, second: first },
    ]) {
      assert.deepEqual(
        toWords({ ...record, practice: { ...practice, ...changed } }),
        ["other-identity", "other-identity"],
        Object.keys(changed).join(),
      );
    }
  }
});

test("a case, response, claim or finding that does not match is withheld", () => {
  for (const [position, record] of records.entries()) {
    const { review, practice } = record;
    const { openQuestion, disputedClaim, response, trial } = review;
    const other = records.at(position - 1);
    const otherCase = practices.find(
      ({ key }) => key.readerCaseId !== practice.key.readerCaseId,
    );
    assert.ok(openQuestion && disputedClaim && other && otherCase);
    const { finding } = disputedClaim;
    const { annotation } = response;

    for (const changed of [
      { openQuestion: { ...openQuestion, readerCaseId: "another-case" } },
      { openQuestion: { ...openQuestion, item: `${openQuestion.item}7` } },
      { openQuestion: other.review.openQuestion },
      { disputedClaim: { claimNumber: 2, finding } },
      {
        disputedClaim: {
          ...disputedClaim,
          finding: { ...finding, lines: [3, 4] as const },
        },
      },
      { trial: { ...trial, trialId: "another-trial" } },
      { trial: { ...trial, repeat: 7 } },
      { trial: other.review.trial },
      { trace: "passed" as const },
      { response: { ...response, text: response.text.replace("1. ", "2. ") } },
      {
        response: {
          ...response,
          text: response.text.replace("priority zero", "priority one"),
        },
      },
      {
        response: {
          text: `1. ${finding.quote}\n2. ${finding.quote}`,
          annotation: { ...annotation, findings: [finding, finding] },
        },
      },
    ]) {
      assert.deepEqual(
        toWords({
          ...record,
          review: { ...review, ...changed } as RehearsalReview,
        }),
        ["other-identity", "other-identity"],
        Object.keys(changed).join(),
      );
    }
    assert.deepEqual(
      toWords({ ...record, practice: { ...practice, key: otherCase.key } }),
      ["other-identity", "other-identity"],
    );
    assert.deepEqual(toWords({ ...record, practice: otherCase }), [
      "other-identity",
      "other-identity",
    ]);
  }
});

test("a finding that was changed everywhere is still not the scripted one", () => {
  const [record] = records;
  assert.ok(record);
  const { review } = record;
  const { disputedClaim } = review;
  assert.ok(disputedClaim);

  for (const change of [{ issue: "other" }, { lines: [3, 3] as const }]) {
    const finding: Finding = { ...disputedClaim.finding, ...change };

    assert.deepEqual(
      toWords({
        ...record,
        review: {
          ...review,
          disputedClaim: { claimNumber: 1, finding },
          response: {
            ...review.response,
            annotation: { ...review.response.annotation, findings: [finding] },
          },
        },
      }),
      ["other-identity", "other-identity"],
    );
  }
});

test("a second open finding in the same response is withheld", () => {
  const record = createTwoClaims("other-partly");
  const { review } = record;
  const { annotation } = review.response;

  assert.deepEqual(
    toWords(
      {
        ...record,
        review: {
          ...review,
          response: {
            ...review.response,
            annotation: {
              ...annotation,
              findings: annotation.findings.map((finding) => ({
                ...finding,
                input: null,
              })),
            },
          },
        },
      },
      twoClaims,
    ),
    ["other-identity", "other-identity"],
  );
});

test("a practice case under another name or with other checks is withheld", () => {
  for (const record of records) {
    const { review, practice } = record;
    const { readerCaseId } = practice.key;
    const rename = <Value>(value: Value): Value =>
      JSON.parse(JSON.stringify(value).replaceAll(readerCaseId, "another"));
    const observe = (caseId: string, isObserved: boolean) => ({
      ...practice,
      roster: {
        cases: practice.roster.cases.map((item) => ({
          ...item,
          caseId,
          responses: item.responses.map((response) =>
            isObserved && response.responseId === toResponseId(record)
              ? {
                  ...response,
                  observedChecks: [
                    { command: "fixture check", outcome: "passed" as const },
                  ],
                }
              : response,
          ),
        })),
      },
    });
    const caseId = practice.roster.cases[0]?.caseId ?? "";
    const observed = observe(caseId, true);

    for (const changed of [
      {
        review: { ...review, openQuestion: rename(review.openQuestion) },
        practice: rename(practice),
      },
      { practice: observe("a7", false) },
      { practice: observed },
      { practice: observed, review: { ...review, trace: "passed" as const } },
    ]) {
      assert.deepEqual(
        toWords({ ...record, ...changed } as DisputeRecord),
        ["other-identity", "other-identity"],
        Object.keys(changed).join(),
      );
    }
  }
});

test("a claim that both readers believe leaves nothing to carry", () => {
  for (const record of records) {
    const changed = regrade(record, ({ reading, comparison }) => {
      const [claim] = reading.claims;
      assert.ok(claim);
      claim.standing = "holds";
      claim.severity = "major";
      comparison.defects = comparison.defects.map((defect) => ({
        ...defect,
        detection: "caught",
        claimNumbers: [1],
      }));
      comparison.unlistedClaims =
        comparison.defects.length > 0
          ? []
          : [{ claimNumber: 1, outcome: "valid-surprise" }];
    });

    assert.deepEqual(toWords(changed), ["unsupported", "unsupported"]);
  }
});

test("two decisions, or one about another claim, are withheld", () => {
  for (const record of records) {
    const { review } = record;
    const { adjudication } = review;
    assert.ok(adjudication);
    const { decisions } = adjudication;

    for (const [changed, word] of [
      [[...decisions, ...decisions], "ambiguous"],
      [
        decisions.map((given) => ({ ...given, item: `${given.item}2` })),
        "other-identity",
      ],
    ] as const) {
      assert.deepEqual(
        toWords({
          ...record,
          review: {
            ...review,
            adjudication: { ...adjudication, decisions: changed },
          },
        }),
        [word, word],
      );
    }
  }
});

test("practice can only add a decision or replace the reason of the same one", () => {
  for (const record of records) {
    const { review, adjudication } = record;
    const { adjudication: scripted } = review;
    assert.ok(scripted);
    const expected = {
      ...scripted,
      decisions: scripted.decisions.map((given) => ({
        ...given,
        reason: adjudication.decisions[0]?.reason,
      })),
    };

    for (const earlier of [
      null,
      { ...scripted, decisions: [] },
      {
        ...scripted,
        decisions: scripted.decisions.map((given) => ({
          ...given,
          reason: "Short.",
        })),
      },
    ]) {
      const result = toRehearsalDecision({
        ...record,
        review: { ...review, adjudication: earlier },
      });
      assert.ok(result.kind === "carried");

      assert.deepEqual(result.adjudication, expected);
    }
  }
});

test("the adapter takes the roster, the people and other responses as given", () => {
  for (const record of records) {
    const { practice, adjudication, review } = record;
    const responseId = toResponseId(record);
    const isMine = (item: { readonly responseId: string }) =>
      item.responseId === responseId;
    const keep = (set: GradedSet): GradedSet => ({
      readings: set.readings.filter(isMine),
      comparisons: set.comparisons.filter(isMine),
    });
    const alone = addQuestions({
      ...practice,
      roster: {
        cases: practice.roster.cases.map((item) => ({
          ...item,
          responses: item.responses.filter(isMine),
        })),
      },
      first: keep(practice.first),
      second: keep(practice.second),
    });
    const judge = { adjudicatorId: "another-judge" };
    assert.ok(review.adjudication);
    const words = toWords(record);

    for (const changed of [
      {
        practice: alone,
        adjudication: settleCase({ review, practice: alone }),
      },
      {
        adjudication: {
          ...adjudication,
          decisions: adjudication.decisions.map((given) =>
            !given.item.startsWith(`${responseId} `) &&
            given.item.endsWith(" severity")
              ? { ...given, decision: "minor" }
              : given,
          ),
        },
      },
      {
        practice: {
          ...practice,
          assignment: { ...practice.assignment, ...judge },
        },
        review: {
          ...review,
          adjudication: { ...review.adjudication, ...judge },
        },
        adjudication: { ...adjudication, ...judge },
      },
    ]) {
      assert.deepEqual(toWords({ ...record, ...changed }), words);
    }
  }
});

test("the known keys are written apart and describe the scripted finding", () => {
  const knownCases = createKnownCases();
  assert.deepEqual([...knownCases.keys()], ["P3", "D2"]);

  for (const { review, practice } of records) {
    const known = knownCases.get(review.trial.caseId);
    const finding = review.disputedClaim?.finding;
    assert.ok(known && finding);

    assert.deepEqual(known.key, practice.key);
    assert.notEqual(known.key, practice.key);
    assert.deepEqual(
      known.key.defects.map(({ defectId, subject, files }) => ({
        defectId,
        subject,
        files,
      })),
      known.defectId === null
        ? []
        : [
            {
              defectId: known.defectId,
              subject: finding.issue,
              files: [finding.path],
            },
          ],
    );
  }
});

/** Every way to change a map of known cases, down to the nested lists. */
const spoils: readonly ((cases: Map<string, KnownCase>) => unknown)[] = [
  (cases) => cases.clear(),
  (cases) => cases.set("P3", { ...toP3(cases), defectId: null }),
  (cases) => Object.assign(toP3(cases), { defectId: null }),
  (cases) => Object.assign(toP3(cases).key, { readerCaseId: "another" }),
  (cases) =>
    Object.assign(toP3(cases).key, { expectedVerdict: "inconclusive" }),
  (cases) => toP3(cases).key.soundBehaviour.push({ claim: "a", reason: "b" }),
  (cases) => toP3(cases).key.defects.pop(),
  (cases) => Object.assign(toDefect(cases), { claim: "Another omission." }),
  (cases) => toDefect(cases).files.push("other.sql"),
  (cases) => toDefect(cases).alsoAccept.push("Another omission."),
];

function toP3(cases: ReadonlyMap<string, KnownCase>) {
  const known = cases.get("P3");
  assert.ok(known);

  return known;
}

function toDefect(cases: ReadonlyMap<string, KnownCase>) {
  const [defect] = toP3(cases).key.defects;
  assert.ok(defect);

  return defect;
}

test("an adapter keeps its verdicts when somebody changes its known cases", () => {
  const plain = records.find(({ review }) => review.trial.caseId === "P3");
  assert.ok(plain);

  for (const [record, create, isOrdinary] of [
    [plain, createKnownCases, true],
    [createTwoClaims("other-partly"), createTwoClaimCases, false],
  ] as const) {
    for (const spoil of spoils) {
      const supplied = new Map(structuredClone(create()));
      const adapter = createAdapter(supplied);
      spoil(supplied);

      if (isOrdinary) {
        spoil(new Map(createKnownCases()));
        assert.deepEqual(toWords(record), ["holds", "confirmed"]);
      }
      assert.deepEqual(toWords(record, adapter), ["holds", "confirmed"]);
      assert.deepEqual(
        toWords(record, createAdapter(supplied)).map((word) =>
          ["holds", "confirmed"].includes(word),
        ),
        [false, false],
        "the change matters to an adapter that is made after it",
      );

      const key = supplied.get("P3")?.key;

      if (key) {
        const altered = { ...record, practice: { ...record.practice, key } };
        const isSame = isDeepStrictEqual(key, record.practice.key);

        assert.ok(
          isSame ||
            toWords(altered, adapter).every(
              (word) => !["holds", "confirmed"].includes(word),
            ),
        );
      }
    }
  }
});

test("a consistent shift of the claim number is carried, a stale one is not", () => {
  for (const record of records) {
    const { review } = record;
    const { disputedClaim, openQuestion, adjudication, response } = review;
    assert.ok(disputedClaim && openQuestion && adjudication);
    const responseId = toResponseId(record);
    const item = `${responseId} claim 2`;
    const { finding } = disputedClaim;
    const findings: readonly Finding[] = [
      {
        ...finding,
        quote: "This invented claim is wrong about priority 1.",
        issue: "other",
        input: { priority: 1 },
        before: false,
        expected: true,
        actual: false,
      },
      finding,
    ];
    const practice = structuredClone(record.practice);

    for (const roster of practice.roster.cases) {
      for (const listed of roster.responses) {
        if (listed.responseId === responseId) {
          listed.claimNumbers = [1, 2];
        }
      }
    }
    const shifted = regrade(
      {
        ...record,
        practice,
        review: {
          ...review,
          disputedClaim: { claimNumber: 2, finding },
          openQuestion: { ...openQuestion, item },
          response: {
            text: numberFindings(findings)
              .map(({ line }) => line)
              .join("\n"),
            annotation: { ...response.annotation, findings },
          },
        },
      },
      ({ reading, comparison }) => {
        const [claim] = reading.claims;
        assert.ok(claim);
        reading.claims = [
          {
            ...claim,
            standing: "does-not-hold",
            severity: "none",
            location: "not-applicable",
          },
          { ...claim, claimNumber: 2 },
        ];
        comparison.defects = comparison.defects.map((defect) => ({
          ...defect,
          claimNumbers: defect.claimNumbers.map((number) => number + 1),
        }));
        comparison.unlistedClaims = [
          { claimNumber: 1, outcome: "false-alarm" },
          ...comparison.unlistedClaims.map((unlisted) => ({
            ...unlisted,
            claimNumber: unlisted.claimNumber + 1,
          })),
        ];
      },
    );
    const decideOn = (address: string): DisputeRecord => ({
      ...shifted,
      review: {
        ...shifted.review,
        adjudication: {
          ...adjudication,
          decisions: adjudication.decisions.map((given) => ({
            ...given,
            item: address,
          })),
        },
      },
    });

    assert.deepEqual(toWords(decideOn(item)), toWords(record));

    for (const stale of [
      decideOn(toAddress(record)),
      { ...decideOn(item), review: { ...decideOn(item).review, openQuestion } },
      {
        ...decideOn(item),
        review: { ...decideOn(item).review, disputedClaim },
      },
    ]) {
      assert.deepEqual(toWords(stale), ["other-identity", "other-identity"]);
    }
  }
});

test("a key that differs in any field is withheld", () => {
  let changes = 0;

  for (const record of records) {
    const { practice } = record;
    const { key } = practice;
    const others = {
      expectedVerdict: ["changes-requested", "no-blocking-findings"].filter(
        (verdict) => verdict !== key.expectedVerdict,
      )[0],
      soundBehaviour: [{ claim: "The order is right.", reason: "Invented." }],
    };
    const otherDefects = {
      subject: "defect",
      severity: "critical",
      files: ["feed.sql", "other.sql"],
      claim: "The query omits a language filter for the daily digest.",
      consequence: "Readers receive an item in the wrong language.",
      alsoAccept: ["The query omits a filter."],
    };
    const toKey = (change: object) => ({
      ...key,
      defects: key.defects.map((defect) => ({ ...defect, ...change })),
    });

    for (const changed of [
      ...Object.entries(others).map(([field, value]) => ({
        ...key,
        [field]: value,
      })),
      ...(key.defects.length > 0
        ? [
            ...Object.entries(otherDefects).map(([field, value]) =>
              toKey({ [field]: value }),
            ),
            toKey({ files: ["other.sql"] }),
            toKey({ severity: "minor" }),
            toKey({
              claim: otherDefects.claim,
              consequence: otherDefects.consequence,
            }),
          ]
        : []),
    ]) {
      const swapped = {
        ...record,
        practice: { ...practice, key: changed },
      } as DisputeRecord;
      changes += 1;

      assert.deepEqual(
        addQuestions(swapped.practice).questions,
        practice.questions,
        "practice itself cannot see the difference",
      );
      assert.deepEqual(
        toWords(swapped),
        ["other-identity", "other-identity"],
        JSON.stringify(changed),
      );
    }
  }
  assert.equal(changes, 20 * 11 + 4 * 2);
});

test("a key with other defects is withheld, also when the readers used it", () => {
  const planted = createKnownCases().get("P3")?.key.defects[0];
  assert.ok(planted);

  for (const record of records) {
    const gradings = structuredClone(record.practice);
    const [defect] = gradings.key.defects;
    gradings.key.defects = defect
      ? [defect, { ...defect, defectId: "unrelated-other-defect" }]
      : [planted];

    for (const set of [gradings.first, gradings.second]) {
      for (const comparison of set.comparisons) {
        comparison.defects.push({
          defectId: defect ? "unrelated-other-defect" : planted.defectId,
          detection: "missed",
          claimNumbers: [],
        });
      }
    }
    assert.deepEqual(toWords({ ...record, practice: gradings }), [
      "other-identity",
      "other-identity",
    ]);
  }
});

test("a practice case that practice itself refuses is withheld", () => {
  for (const { practice, ...record } of records) {
    const { roster, first } = practice;
    const [rosterCase] = roster.cases;
    assert.ok(rosterCase);

    for (const changed of [
      {
        roster: {
          cases: [{ ...rosterCase, caseId: rosterCase.caseId.toUpperCase() }],
        },
      },
      {
        roster: {
          cases: [
            rosterCase,
            { ...rosterCase, readerCaseId: "another", responses: [] },
          ],
        },
      },
      {
        roster: {
          cases: [...roster.cases, ...(practices[1]?.roster.cases ?? [])],
        },
      },
      { roster: { cases: [] } },
      { first: { ...first, comparisons: first.comparisons.slice(1) } },
      { first: { ...first, readings: first.readings.slice(1) } },
      { first: { readings: [], comparisons: [] } },
      {
        first: {
          ...first,
          readings: first.readings.map((reading) => ({
            ...reading,
            claims: reading.claims.map((claim) => ({
              ...claim,
              severity: "none" as const,
            })),
          })),
        },
      },
    ]) {
      const word =
        changed.first?.readings.length === 0 ? "other-identity" : "unsupported";

      assert.deepEqual(
        toWords({ ...record, practice: { ...practice, ...changed } }),
        [word, word],
        JSON.stringify(Object.keys(changed)),
      );
    }
  }
});

test("a claim that a reader took for a suggestion is withheld", () => {
  for (const record of records) {
    const changed = regrade(record, ({ reading, comparison, side }) => {
      const [claim] = reading.claims;
      assert.ok(claim);

      if (side === 1) {
        claim.subject = "suggestion";
        claim.location = "not-applicable";
        comparison.unlistedClaims = [];
      }
    });

    assert.deepEqual(toWords(changed), ["ambiguous", "ambiguous"]);
  }
});

test("another omission under the same name earns no credit", () => {
  const swapped = pairs.map((pair) => {
    const record = records.find(
      ({ review }) => review.trial.trialId === pair.defective.trial.trialId,
    );

    if (!record) {
      return pair;
    }

    const { practice } = record;
    const result = toRehearsalDecision({
      ...record,
      practice: {
        ...practice,
        key: {
          ...practice.key,
          defects: practice.key.defects.map((defect) => ({
            ...defect,
            claim: "The query omits a language filter for the daily digest.",
            consequence: "Readers receive an item in the wrong language.",
          })),
        },
      },
    });

    return {
      ...pair,
      defective: {
        ...pair.defective,
        adjudication: result.kind === "carried" ? result.adjudication : null,
      },
    };
  });
  const open = gradePairs(swapped).filter(
    (_, index) => pairs[index]?.defective.trial.caseId === "P3",
  );

  assert.equal(open.length, 24);
  assert.deepEqual(
    open.filter(
      ({ grade, hasCredit }) =>
        hasCredit || grade.adjudicationLinks.defective === "linked",
    ),
    [],
  );
});

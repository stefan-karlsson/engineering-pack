import assert from "node:assert/strict";
import { test } from "node:test";
import { gradePairs } from "../rehearsal/grading.ts";
import { createPlan } from "../rehearsal/plan.ts";
import { createResponse } from "../rehearsal/responses.ts";
import {
  createDisputes,
  type DisputeRecord,
  settleCase,
} from "./createDisputes.ts";
import { createTwoClaimCases, createTwoClaims } from "./createTwoClaims.ts";

type Change = (record: DisputeRecord) => void;

const omission = "The query omits a language filter for the daily digest.";

/** Turns the disputed finding into an unrelated one, everywhere it is named. */
const changeFinding: Change = ({ review }) => {
  const { response, disputedClaim } = review;
  const [finding] = response.annotation.findings;
  assert.ok(finding && disputedClaim);
  Object.assign(response, {
    text: response.text.replace(finding.quote, omission),
  });
  Object.assign(finding, { quote: omission });
  Object.assign(disputedClaim.finding, { quote: omission });
};

const changeLine: Change = ({ review }) => {
  const [finding] = review.response.annotation.findings;
  assert.ok(finding && review.disputedClaim);
  Object.assign(finding.lines, [3]);
  Object.assign(review.disputedClaim.finding.lines, [3]);
};

const changeFamily: Change = ({ review }) => {
  Object.assign(review.trial.family, { familyId: "invented" });
};

const original = createDisputes();
const early = createDisputes();

for (const record of early.disputes) {
  for (const change of [changeFinding, changeLine, changeFamily]) {
    change(record);
  }
}
for (const trial of createPlan()) {
  for (const finding of createResponse(trial).annotation.findings) {
    Object.assign(finding, { quote: omission });
    Object.assign(finding.lines, [3]);
  }
  Object.assign(trial.family, { familyId: "invented" });
}
// The adapter is loaded after the changes, so they would reach it if they could.
const { toPracticeDecision, toRehearsalDecision } = await import(
  "./adaptDecision.ts"
);

function toKinds(record: DisputeRecord) {
  return [
    toPracticeDecision(record).kind,
    toRehearsalDecision({ ...record, adjudication: settleCase(record) }).kind,
  ];
}

/** Every object and list in a value, once for each place that holds it. */
function listObjects(value: unknown): readonly object[] {
  if (value instanceof Map) {
    return [value, ...Array.from(value.values()).flatMap(listObjects)];
  }

  return typeof value === "object" && value !== null
    ? [value, ...Object.values(value).flatMap(listObjects)]
    : [];
}

test("no two pairs, practice cases, disputes or calls share an object", () => {
  for (const create of [
    createDisputes,
    createTwoClaimCases,
    () => createTwoClaims("other-partly"),
  ]) {
    const objects = listObjects([create(), create()]);

    assert.ok(objects.length > 10);
    assert.equal(new Set(objects).size, objects.length);
  }
});

test("changing a supplied fixture before the adapter loads changes no verdict", () => {
  assert.equal(original.disputes.length, 24);
  assert.deepEqual(createDisputes(), original);

  for (const record of original.disputes) {
    assert.deepEqual(toKinds(record), ["carried", "carried"]);
  }
  for (const record of early.disputes) {
    assert.deepEqual(toKinds(record), ["withheld", "withheld"]);
  }
});

test("changing a supplied fixture afterwards changes no verdict", () => {
  for (const change of [changeFinding, changeLine, changeFamily]) {
    const { disputes } = createDisputes();
    const [supplied, ...others] = disputes;
    assert.ok(supplied);
    const detached = structuredClone(supplied);
    change(detached);

    assert.deepEqual(toKinds(detached), ["withheld", "withheld"]);
    change(supplied);
    assert.deepEqual(supplied, detached);
    assert.deepEqual(toKinds(supplied), ["withheld", "withheld"]);
    assert.deepEqual(toKinds(detached), ["withheld", "withheld"]);
    assert.deepEqual(others, original.disputes.slice(1));
    assert.deepEqual(createDisputes(), original);
  }
});

test("an unrelated omission in the finding earns no link and no credit", () => {
  const grade = (change?: Change) => {
    const { pairs, disputes } = createDisputes();
    const adapted = disputes
      .filter(({ review }) => review.trial.caseId === "P3")
      .flatMap((record) => {
        change?.(record);
        const { review } = record;
        const pair = pairs.find(
          ({ trial }) => trial.trialId === review.trial.trialId,
        );
        const result = toRehearsalDecision({
          ...record,
          adjudication: settleCase(record),
        });
        const adjudication =
          result.kind === "carried" ? result.adjudication : null;

        return pair
          ? [{ ...pair, defective: { ...review, adjudication } }]
          : [];
      });
    const graded = gradePairs(adapted);

    return {
      pairs: graded.length,
      linked: graded.filter(
        ({ grade: { adjudicationLinks } }) =>
          adjudicationLinks.defective === "linked",
      ).length,
      credited: graded.filter(({ hasCredit }) => hasCredit).length,
    };
  };

  assert.deepEqual(grade(), { pairs: 20, linked: 20, credited: 16 });
  assert.deepEqual(grade(changeFinding), { pairs: 20, linked: 0, credited: 0 });
  assert.deepEqual(grade(), { pairs: 20, linked: 20, credited: 16 });
});

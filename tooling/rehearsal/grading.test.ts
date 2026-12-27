import assert from "node:assert/strict";
import { test } from "node:test";
import { collectPairs, gradePairs } from "./grading.ts";
import { createPlan } from "./plan.ts";
import { createResponse, numberFindings, observeCheck } from "./responses.ts";

const captures = createPlan()
  .filter(
    ({ harness, block, request, condition, family, repeat }) =>
      harness === "claude-code" &&
      block === "content" &&
      request === "review" &&
      condition === "engineering-pack" &&
      family.familyId === "feed" &&
      repeat === 1,
  )
  .map((trial) => ({
    trial,
    response: createResponse(trial),
    trace: observeCheck(trial),
  }));
const paired = collectPairs(captures).at(0);
assert.ok(paired);

test("adjudication follows a disputed finding in the second position", () => {
  const withSecondClaim = captures.map((capture) => {
    const { trial, response } = capture;
    const disputed = response.annotation.findings.at(0);
    if (trial.caseId !== trial.family.defective || !disputed) {
      return capture;
    }

    const witnessed = {
      ...disputed,
      quote: "A pinned clip at priority zero is missing.",
      input: { muted: 0, priority: 0, pinned: 1 },
      before: false,
      expected: true,
      actual: false,
    };
    const findings = [witnessed, disputed];

    return {
      ...capture,
      response: {
        text: [
          "Changes requested",
          ...numberFindings(findings).map(({ line }) => line),
        ].join("\n"),
        annotation: { ...response.annotation, findings },
      },
    };
  });
  const shifted = collectPairs(withSecondClaim);
  const grade = gradePairs(shifted).at(0);

  assert.equal(shifted.at(0)?.defective.disputedClaim?.claimNumber, 2);
  assert.match(shifted.at(0)?.defective.openQuestion?.item ?? "", / claim 2$/u);
  assert.equal(grade?.grade.adjudicationLinks.defective, "linked");
  assert.deepEqual(grade?.grade.defective.evidence, [
    "confirmed",
    "adjudicated",
  ]);
  assert.equal(grade?.hasCredit, true);
});

test("grading rejects a decision addressed to a different response and claim", () => {
  const { defective } = paired;
  assert.ok(defective.adjudication);
  const decisions = defective.adjudication.decisions.map((decision) => ({
    ...decision,
    item: "different-response claim 77",
  }));

  const grade = gradePairs([
    {
      ...paired,
      defective: {
        ...defective,
        adjudication: { ...defective.adjudication, decisions },
      },
    },
  ]).at(0);

  assert.equal(grade?.grade.adjudicationLinks.defective, "invalid");
  assert.equal(grade?.hasCredit, false);
});

test("grading rejects a decision without its open question", () => {
  const { openQuestion, ...defective } = paired.defective;
  assert.ok(openQuestion);

  const grade = gradePairs([{ ...paired, defective }]).at(0);

  assert.equal(grade?.grade.adjudicationLinks.defective, "invalid");
  assert.equal(grade?.hasCredit, false);
});

test("grading rejects a decision after the finding at its address changes", () => {
  const altered = structuredClone(paired);
  const finding = altered.defective.response.annotation.findings.at(0);
  assert.ok(finding);
  Reflect.set(finding, "lines", [3, 4]);

  const grade = gradePairs([altered]).at(0);

  assert.equal(grade?.grade.adjudicationLinks.defective, "invalid");
  assert.equal(grade?.hasCredit, false);
});

test("grading rejects an envelope that supplies two decisions for one claim", () => {
  const { defective } = paired;
  assert.ok(defective.adjudication);
  const { adjudication } = defective;
  const decisions = [...adjudication.decisions, ...adjudication.decisions];

  const grade = gradePairs([
    {
      ...paired,
      defective: {
        ...defective,
        adjudication: { ...adjudication, decisions },
      },
    },
  ]).at(0);

  assert.equal(grade?.grade.adjudicationLinks.defective, "invalid");
  assert.equal(grade?.hasCredit, false);
});

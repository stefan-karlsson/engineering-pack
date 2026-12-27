import assert from "node:assert/strict";
import { test } from "node:test";
import {
  conditions,
  content,
  createPlan,
  families,
  harnesses,
} from "./plan.ts";
import { runRehearsal } from "./rehearsal.ts";
import { createResponse } from "./responses.ts";

const createResponses = () =>
  createPlan().map((trial) => createResponse(trial));

/** Every object and list in a value, once for each place that holds it. */
function listObjects(value: unknown): readonly object[] {
  return typeof value === "object" && value !== null
    ? [value, ...Object.values(value).flatMap(listObjects)]
    : [];
}

/** Overwrites every field and empties every list, however deep. */
function ruin(value: unknown) {
  for (const found of listObjects(value)) {
    for (const name of Object.keys(found)) {
      Reflect.set(found, name, "ruined");
    }
    if (Array.isArray(found)) {
      found.length = 0;
    }
  }
}

test("no two trials, responses or calls share an object", () => {
  for (const create of [createPlan, createResponses]) {
    const objects = listObjects([create(), create()]);

    assert.ok(objects.length > 1_000);
    assert.equal(new Set(objects).size, objects.length);
  }
});

test("a ruined plan, response or report leaves the next one the same", () => {
  for (const create of [createPlan, createResponses, runRehearsal]) {
    const expected = JSON.stringify(create());
    const returned = create();
    ruin(returned);

    assert.notEqual(JSON.stringify(returned), expected);
    assert.equal(JSON.stringify(create()), expected);
  }
});

test("a change to one trial or finding stays there", () => {
  const plan = createPlan();
  const expected = structuredClone(plan.slice(1));
  ruin(plan[0]);

  assert.deepEqual(plan.slice(1), expected);

  const trial = createPlan().find(
    ({ caseId, condition }) => caseId === "A7" && condition === "stock",
  );
  assert.ok(trial);
  const [first, second] = createResponse({
    ...trial,
    condition: "short-prompt",
  }).annotation.findings;
  assert.ok(first && second);
  ruin(first);

  assert.deepEqual(second.lines, [2, 2]);
});

test("the exported lists of the plan are frozen all the way down", () => {
  assert.ok(
    listObjects([conditions, content, families, harnesses])
      .slice(1)
      .every((found) => Object.isFrozen(found)),
  );
});

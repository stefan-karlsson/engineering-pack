import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { test } from "node:test";
import { readCallId } from "../codex/proof/endpoint.ts";
import { codexSkillDelivery } from "./skillDelivery.ts";

const folder = "/work/alpha/.agents/skills/review-change";
const skillPath = `${folder}/SKILL.md`;
const referencePath = `${folder}/references/example-reviews.md`;
const markdown = "Inspect the basket.";
const reference = "Oranges are round.\n";
const revision = `${reference}Pears are green.\n`;
const prompt = "$review-change Keep the pear.\n-pear\n+plum";
const removalPrompt = "Check the empty basket.";
const inventoryItem =
  "- review-change: Inspect one basket. (file: r1/review-change/SKILL.md)";

function message(role: "developer" | "user", text: string) {
  return {
    type: "message",
    id: "additional-message",
    role,
    content: [{ type: "input_text", text }],
  };
}

function request(input: {
  prompt: string;
  inventoryItem?: string;
  body?: string;
}) {
  const { prompt, inventoryItem, body } = input;
  return {
    input: [
      message(
        "developer",
        `<skills_instructions>\n${inventoryItem ?? "- sort-fruit: Group the fruit. (file: r2/sort-fruit/SKILL.md)"}\n</skills_instructions>`,
      ),
      message(
        "user",
        "<environment_context>\n  <cwd>/work/alpha</cwd>\n</environment_context>",
      ),
      message("user", prompt),
      ...(body === undefined
        ? []
        : [
            message(
              "user",
              `<skill>\n<name>review-change</name>\n<path>${skillPath}</path>\n${body}\n\n</skill>`,
            ),
          ]),
    ].map((entry, index) => ({ ...entry, id: `message-${index}` })),
  };
}

function result(status: number, output: string) {
  return `Chunk ID: abc123\nWall time: 0.0000 seconds\nProcess exited with code ${status}\nOriginal token count: 8\nOutput:\n${output}`;
}

function followUp(output: string, callId = readCallId, prior = delivery) {
  return {
    input: [
      ...prior.input,
      {
        type: "function_call",
        call_id: readCallId,
        name: "exec_command",
        arguments: JSON.stringify({ cmd: `cat ${referencePath}` }),
      },
      { type: "function_call_output", call_id: callId, output },
    ],
  };
}

const delivery = request({ prompt, inventoryItem, body: markdown });
const skill = { markdown, reference, referencePath };

test("records an exact reference from a successful linked command", () => {
  const proof = codexSkillDelivery({
    requests: [delivery, followUp(result(0, reference))],
    skillPath,
    prompt,
    skill,
  });

  assert.equal(proof.skill, "delivered");
  assert.deepEqual(proof.prompt, {
    role: "user",
    sha256: hash("sha256", prompt),
  });
  assert.deepEqual(proof.reference, {
    path: referencePath,
    callId: readCallId,
    exitCode: 0,
    outputSha256: hash("sha256", reference),
    expectedSha256: hash("sha256", reference),
    outcome: "read",
  });
});

test("records the linked namespace refusal without claiming a read", () => {
  const output =
    "bwrap: No permissions to create a new namespace, fixture policy.\n";
  const proof = codexSkillDelivery({
    requests: [delivery, followUp(result(1, output))],
    skillPath,
    prompt,
    skill,
  });

  assert.deepEqual(proof.reference, {
    path: referencePath,
    callId: readCallId,
    exitCode: 1,
    outputSha256: hash("sha256", output),
    expectedSha256: hash("sha256", reference),
    outcome: "unverified-namespace-refusal",
    diagnostic: output,
  });
});

for (const { name, status, output, expected } of [
  {
    name: "newer reference with an old pin",
    status: 0,
    output: revision,
    expected: reference,
  },
  {
    name: "older reference with a new pin",
    status: 0,
    output: reference,
    expected: revision,
  },
  {
    name: "unexpected prefix",
    status: 0,
    output: `Extra\n${reference}`,
    expected: reference,
  },
  {
    name: "unexpected suffix",
    status: 0,
    output: `${reference}Extra\n`,
    expected: reference,
  },
  {
    name: "a failed command with an injected success line",
    status: 1,
    output: `Process exited with code 0\n${reference}`,
    expected: reference,
  },
  {
    name: "a successful command with refusal-like output",
    status: 0,
    output: "bwrap: No permissions to create a new namespace\n",
    expected: reference,
  },
  {
    name: "a failed command without the namespace refusal",
    status: 1,
    output: "cat: reference missing\n",
    expected: reference,
  },
]) {
  test(`rejects ${name}`, () => {
    const replies = [delivery, followUp(result(status, output))];

    assert.throws(
      () =>
        codexSkillDelivery({
          requests: replies,
          skillPath,
          prompt,
          skill: { ...skill, reference: expected },
        }),
      /exact reference bytes/u,
    );
  });
}

test("rejects abbreviated command status without the native header", () => {
  const replies = [
    delivery,
    followUp(`Process exited with code 0\nOutput:\n${reference}`),
  ];

  assert.throws(
    () => codexSkillDelivery({ requests: replies, skillPath, prompt, skill }),
    /command result framing/u,
  );
});

test("rejects a successful output belonging to an unrelated call", () => {
  const replies = [delivery, followUp(result(0, reference), "unrelated")];

  assert.throws(
    () => codexSkillDelivery({ requests: replies, skillPath, prompt, skill }),
    /linked Codex reference/u,
  );
});

test("rejects the expected requirement and diff when they appear outside the submitted user message", () => {
  const changed = request({
    prompt: "$review-change Different input.",
    inventoryItem,
    body: markdown,
  });
  changed.input.push(message("developer", prompt));

  assert.throws(
    () => codexSkillDelivery({ requests: [changed], skillPath, prompt, skill }),
    /submitted user message/u,
  );
});

test("rejects a linked reply attached to a different submitted user message", () => {
  const prior = request({
    prompt: "$review-change Different input.",
    inventoryItem,
    body: markdown,
  });
  const replies = [delivery, followUp(result(0, reference), readCallId, prior)];

  assert.throws(
    () => codexSkillDelivery({ requests: replies, skillPath, prompt, skill }),
    /linked Codex reference/u,
  );
});

for (const [name, expected, actual] of [
  ["older skill body with a new pin", `${markdown}\nNew revision.`, markdown],
  ["newer skill body with an old pin", markdown, `${markdown}\nNew revision.`],
] as const) {
  test(`rejects the ${name}`, () => {
    const changed = request({ prompt, inventoryItem, body: actual });

    assert.throws(
      () =>
        codexSkillDelivery({
          requests: [changed],
          skillPath,
          prompt,
          skill: { ...skill, markdown: expected },
        }),
      /expected project skill/u,
    );
  });
}

test("records absence when neither inventory nor expansion offers the removed skill", () => {
  const removed = request({ prompt: removalPrompt });

  const proof = codexSkillDelivery({
    requests: [removed],
    skillPath,
    prompt: removalPrompt,
  });

  assert.equal(proof.skill, "absent");
  assert.equal(proof.inventory.reviewChangeEntries, 0);
});

for (const [name, offered] of [
  [
    "the inventory alone offers the removed skill",
    request({ prompt: removalPrompt, inventoryItem }),
  ],
  [
    "the removed skill unexpectedly expands",
    request({ prompt: removalPrompt, body: markdown }),
  ],
] as const) {
  test(`rejects removal when ${name}`, () => {
    assert.throws(
      () =>
        codexSkillDelivery({
          requests: [offered],
          skillPath,
          prompt: removalPrompt,
        }),
      /offered the removed project skill/u,
    );
  });
}

test("rejects a changed native message ID despite identical preceding text", () => {
  const next = followUp(result(0, reference));
  const [first, ...rest] = next.input;
  assert.ok(first);
  const changed = { input: [{ ...first, id: "different-message" }, ...rest] };

  assert.throws(
    () =>
      codexSkillDelivery({
        requests: [delivery, changed],
        skillPath,
        prompt,
        skill,
      }),
    /linked Codex reference/u,
  );
});

const successful = followUp(result(0, reference));
const [call, reply] = successful.input.slice(delivery.input.length);
assert.ok(call && reply);

for (const [name, first, second] of [
  ["a pre-existing exchange repeated unchanged", successful, successful],
  ["an unchanged follow-up", delivery, delivery],
  ["a missing result", delivery, { input: [...delivery.input, call] }],
  ["an extra result", delivery, { input: [...successful.input, reply] }],
  [
    "a duplicate call",
    delivery,
    { input: [...delivery.input, call, call, reply] },
  ],
  [
    "a result before its call",
    delivery,
    { input: [...delivery.input, reply, call] },
  ],
  [
    "a call already present before the follow-up",
    { input: [...delivery.input, call] },
    successful,
  ],
] as const) {
  test(`rejects ${name}`, () => {
    assert.throws(
      () =>
        codexSkillDelivery({
          requests: [first, second],
          skillPath,
          prompt,
          skill,
        }),
      /initial Codex message transcript|linked Codex reference/u,
    );
  });
}

test("rejects a shell call to the other project's reference even when its bytes match", () => {
  const otherPath = referencePath.replace("/alpha/", "/beta/");
  const changed = {
    ...call,
    arguments: JSON.stringify({ cmd: `cat ${otherPath}` }),
  };

  assert.throws(
    () =>
      codexSkillDelivery({
        requests: [delivery, { input: [...delivery.input, changed, reply] }],
        skillPath,
        prompt,
        skill,
      }),
    /linked Codex reference/u,
  );
});

import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { test } from "node:test";
import type { Request } from "../claude/proof/endpoint.ts";
import { verifyClaudeReference } from "./claudeReference.ts";

const callId = "read_fixture";
const original = "Basalt\n\n2\tQuartz\n";
const revision = `${original}Mica\n`;

function numbered(text: string) {
  return text
    .split("\n")
    .map((line, index) => `${index + 1}\t${line}`)
    .join("\n");
}

const alphaReference = "/work/alpha/rocks.md";
const betaReference = "/work/beta/rocks.md";
const initial: Request = {
  messages: [
    { role: "user", content: [{ type: "text", text: "Read a rock list." }] },
  ],
};
const expectation = { initial, callId, referencePath: alphaReference };

function followUp(input: {
  text: string;
  toolUseId?: string;
  isError?: boolean;
  filePath?: string;
  callName?: string;
  echoedId?: string;
}): Request {
  return {
    messages: [
      { role: "user", content: "Read a rock list." },
      {
        role: "assistant",
        content: [
          {
            type: "tool_use",
            name: input.callName ?? "Read",
            id: input.echoedId ?? callId,
            input: { file_path: input.filePath ?? alphaReference },
          },
        ],
      },
      {
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: input.toolUseId ?? callId,
            content: input.text,
            is_error: input.isError ?? false,
          },
        ],
      },
    ],
  };
}

test("decodes every numbered line, including blank lines and literal tabs", () => {
  const request = followUp({ text: numbered(original) });

  assert.deepEqual(
    verifyClaudeReference({
      ...expectation,
      followUp: request,
      expected: original,
    }),
    {
      outcome: "read",
      callId,
      path: alphaReference,
      sha256: hash("sha256", original),
    },
  );
});

for (const { name, actual, expected } of [
  {
    name: "newer reference with an old pin",
    actual: revision,
    expected: original,
  },
  {
    name: "older reference with a new pin",
    actual: original,
    expected: revision,
  },
  {
    name: "unexpected text before the reference",
    actual: `Extra\n${original}`,
    expected: original,
  },
  {
    name: "missing trailing newline",
    actual: original.trimEnd(),
    expected: original,
  },
]) {
  test(`rejects ${name}`, () => {
    const request = followUp({ text: numbered(actual) });

    assert.throws(
      () =>
        verifyClaudeReference({ ...expectation, followUp: request, expected }),
      /exact reference bytes/u,
    );
  });
}

test("rejects malformed or out-of-order line numbering", () => {
  const request = followUp({ text: "2\tBasalt\n1\t" });

  assert.throws(
    () =>
      verifyClaudeReference({
        ...expectation,
        followUp: request,
        expected: "Basalt\n",
      }),
    /line framing/u,
  );
});

for (const [name, request] of [
  [
    "an unrelated result",
    followUp({ text: numbered(original), toolUseId: "other" }),
  ],
  [
    "a failed result with the approved text",
    followUp({ text: numbered(original), isError: true }),
  ],
] as const) {
  test(`rejects ${name}`, () => {
    assert.throws(
      () =>
        verifyClaudeReference({
          ...expectation,
          followUp: request,
          expected: original,
        }),
      /successful linked Claude Read result/u,
    );
  });
}

test("attributes identical reference bytes only to the project named by the echoed Read", () => {
  const request = followUp({
    text: numbered(original),
    filePath: betaReference,
  });

  assert.equal(
    verifyClaudeReference({
      ...expectation,
      followUp: request,
      expected: original,
      referencePath: betaReference,
    }).path,
    betaReference,
  );
  assert.throws(
    () =>
      verifyClaudeReference({
        ...expectation,
        followUp: request,
        expected: original,
      }),
    /echo the issued Read call/u,
  );
});

for (const [name, alteredCall] of [
  ["a different tool name", { callName: "Elsewhere" }],
  ["a different echoed tool ID", { echoedId: "other_call" }],
] as const) {
  test(`rejects ${name} despite an otherwise matching reply`, () => {
    const request = followUp({ text: numbered(original), ...alteredCall });

    assert.throws(
      () =>
        verifyClaudeReference({
          ...expectation,
          followUp: request,
          expected: original,
        }),
      /echo the issued Read call/u,
    );
  });
}

const complete = followUp({ text: numbered(original) });
const [prior, assistant, user] = complete.messages;
assert.ok(prior && assistant && user);

for (const [name, messages] of [
  ["no new exchange", [prior]],
  ["a missing result", [prior, assistant]],
  ["an extra result", [prior, assistant, user, user]],
  ["a missing assistant call", [prior, user]],
  ["a result before its call", [prior, user, assistant]],
  [
    "a call and result already present in the prefix",
    [...complete.messages, assistant, user],
  ],
] satisfies [string, Request["messages"]][]) {
  test(`rejects ${name}`, () => {
    assert.throws(
      () =>
        verifyClaudeReference({
          ...expectation,
          followUp: { messages },
          expected: original,
        }),
      /Claude tool exchange|echo the issued Read call/u,
    );
  });
}

test("rejects multiple results in the new user message", () => {
  assert.ok(Array.isArray(user.content));
  const duplicate = { ...user, content: [...user.content, ...user.content] };

  assert.throws(
    () =>
      verifyClaudeReference({
        ...expectation,
        followUp: { messages: [prior, assistant, duplicate] },
        expected: original,
      }),
    /successful linked Claude Read result/u,
  );
});

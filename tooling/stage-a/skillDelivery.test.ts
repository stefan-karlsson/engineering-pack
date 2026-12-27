import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { test } from "node:test";
import { readCallId } from "../codex/proof/endpoint.ts";
import { codexSkillDelivery } from "./skillDelivery.ts";

const project = "/work/alpha";
const folder = `${project}/.agents/skills/review-change`;
const skillPath = `${folder}/SKILL.md`;
const referencePath = `${folder}/references/example-reviews.md`;
const markdown = "Inspect the basket.";
const reference = "Oranges are round.\n";
const revision = `${reference}Pears are green.\n`;
const prompt = "$review-change Keep the pear.\n-pear\n+plum";
const removalPrompt = "Would this replace the pear?";
const summaryPrompt = "Summarise the change.";
const description = "Inspect one basket.";
const inventoryItem = `- review-change: ${description} (file: r1/review-change/SKILL.md)`;

const threadId = "00000000-0000-4000-8000-000000000001";
const turnId = "00000000-0000-4000-8000-000000000002";
const installationId = "00000000-0000-4000-8000-000000000003";
const contextWindowId = "00000000-0000-4000-8000-000000000004";
const windowId = `${threadId}:0`;
const catalog = "Use the supplied evidence.";
const readOnlyPermissions =
  "<permissions instructions>\nFilesystem sandboxing defines which files can be read or written. `sandbox_mode` is `read-only`: The sandbox only permits reading files. Network access is restricted.\nApproval policy is currently never. Do not provide the `sandbox_permissions` for any reason, commands will be rejected.\n</permissions instructions>";
const environment =
  '<environment_context>\n  <cwd>/work/alpha</cwd>\n  <shell>bash</shell>\n  <current_date>2026-12-27</current_date>\n  <timezone>Etc/UTC</timezone>\n  <filesystem><workspace_roots><root>/work/alpha</root></workspace_roots><permission_profile type="managed"><file_system type="restricted"><entry access="read"><special>:root</special></entry></file_system></permission_profile></filesystem>\n</environment_context>';
const envelope = {
  store: false,
  prompt_cache_key: threadId,
  client_metadata: {
    "x-codex-installation-id": installationId,
    "x-codex-window-id": windowId,
    "x-codex-turn-metadata": JSON.stringify({
      thread_id: threadId,
      session_id: threadId,
      installation_id: installationId,
      turn_id: turnId,
      root_turn_id: turnId,
      context_window_id: contextWindowId,
      window_id: windowId,
      window_number: 0,
      sandbox: "seccomp",
      sandbox_mode: "read-only",
    }),
    thread_id: threadId,
    session_id: threadId,
    turn_id: turnId,
    root_turn_id: turnId,
  },
};

function checkDelivery(
  input: Omit<
    Parameters<typeof codexSkillDelivery>[0],
    "threadId" | "skill" | "requests" | "project"
  > & {
    requests: readonly object[];
    skill?: typeof skill;
  },
) {
  const { requests, skill: candidate = skill, ...expected } = input;
  return codexSkillDelivery({
    ...expected,
    project,
    skill: candidate,
    threadId,
    requests: requests.map((payload) => ({ ...envelope, ...payload })),
  });
}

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
  const inventory = message(
    "developer",
    `<skills_instructions>\n${inventoryItem ?? "- sort-fruit: Group the fruit. (file: r2/sort-fruit/SKILL.md)"}\n</skills_instructions>`,
  );
  inventory.content.push({ type: "input_text", text: readOnlyPermissions });
  return {
    input: [
      message("developer", catalog),
      inventory,
      message("user", environment),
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

function followUp(
  output: string,
  callId = readCallId,
  prior = delivery,
  path = referencePath,
) {
  return {
    input: [
      ...prior.input,
      {
        type: "function_call",
        call_id: readCallId,
        name: "exec_command",
        arguments: JSON.stringify({ cmd: `cat ${path}` }),
      },
      { type: "function_call_output", call_id: callId, output },
    ],
  };
}

const delivery = request({ prompt, inventoryItem, body: markdown });
const skill = {
  markdown,
  body: markdown,
  description,
  reference,
  referencePath,
};
const scenario = "explicit";

test("records an exact reference from a successful linked command", () => {
  const proof = checkDelivery({
    requests: [delivery, followUp(result(0, reference))],
    skillPath,
    prompt,
    scenario,
    skill,
  });

  assert.equal(proof.skill, "delivered");
  assert.deepEqual(proof.prompt, {
    role: "user",
    sha256: hash("sha256", prompt),
  });
  assert.equal(proof.scriptedChoice, "read-reference");
  assert.deepEqual(proof.reference, {
    path: referencePath,
    callId: readCallId,
    tool: "exec_command",
    exitCode: 0,
    outputSha256: hash("sha256", reference),
    expectedSha256: hash("sha256", reference),
    outcome: "read",
  });
});

test("records the linked namespace refusal without claiming a read", () => {
  const output =
    "bwrap: No permissions to create a new namespace, likely because the kernel does not allow non-privileged user namespaces. See <https://deb.li/bubblewrap> or <file:///usr/share/doc/bubblewrap/README.Debian.gz>.\n";
  const proof = checkDelivery({
    requests: [delivery, followUp(result(1, output))],
    skillPath,
    prompt,
    scenario,
    skill,
  });

  assert.equal(proof.scriptedChoice, "read-reference");
  assert.deepEqual(proof.reference, {
    path: referencePath,
    callId: readCallId,
    tool: "exec_command",
    exitCode: 1,
    outputSha256: hash("sha256", output),
    expectedSha256: hash("sha256", reference),
    outcome: "unverified-namespace-refusal",
  });
  const serialized = JSON.stringify(proof);
  assert.ok(!serialized.includes(output.trim()));
  for (const id of [
    threadId,
    installationId,
    contextWindowId,
    turnId,
    windowId,
  ]) {
    assert.ok(!serialized.includes(id));
  }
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
    name: "a refusal-like command with an injected native identifier",
    status: 1,
    output: `bwrap: No permissions to create a new namespace, fixture sentinel ${threadId}\n`,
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
        checkDelivery({
          requests: replies,
          skillPath,
          prompt,
          scenario,
          skill: { ...skill, reference: expected },
        }),
      /exact fixture bytes/u,
    );
  });
}

test("rejects abbreviated command status without the native header", () => {
  const replies = [
    delivery,
    followUp(`Process exited with code 0\nOutput:\n${reference}`),
  ];

  assert.throws(
    () =>
      checkDelivery({
        requests: replies,
        skillPath,
        prompt,
        scenario,
        skill,
      }),
    /command result framing/u,
  );
});

test("rejects a successful output belonging to an unrelated call", () => {
  const replies = [delivery, followUp(result(0, reference), "unrelated")];

  assert.throws(
    () =>
      checkDelivery({
        requests: replies,
        skillPath,
        prompt,
        scenario,
        skill,
      }),
    /linked Codex read/u,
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
    () =>
      checkDelivery({
        requests: [changed],
        skillPath,
        prompt,
        scenario,
        skill,
      }),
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
    () =>
      checkDelivery({
        requests: replies,
        skillPath,
        prompt,
        scenario,
        skill,
      }),
    /linked Codex read/u,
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
        checkDelivery({
          requests: [changed],
          skillPath,
          prompt,
          scenario,
          skill: { ...skill, markdown: expected },
        }),
      /expected project skill/u,
    );
  });
}

test("records a summary request with the skill advertised and no body or tool exchange", () => {
  const receipt = checkDelivery({
    requests: [request({ prompt: summaryPrompt, inventoryItem })],
    scenario: "summary",
    prompt: summaryPrompt,
    skillPath,
    skill,
  });

  assert.equal(receipt.scriptedChoice, "terminal-reply");
  assert.equal(receipt.initialSkillBody, null);
  assert.deepEqual(receipt.calls, []);
});

test("rejects skill expansion in the initial summary request", () => {
  const expanded = request({
    prompt: summaryPrompt,
    inventoryItem,
    body: markdown,
  });

  assert.throws(
    () =>
      checkDelivery({
        requests: [expanded],
        scenario: "summary",
        prompt: summaryPrompt,
        skillPath,
        skill,
      }),
    /before the scripted choice/u,
  );
});

test("records only a linked read when the script requests the skill after a natural prompt", () => {
  const initial = request({ prompt: removalPrompt, inventoryItem });
  const called = {
    type: "function_call",
    call_id: readCallId,
    name: "exec_command",
    arguments: JSON.stringify({ cmd: `cat ${skillPath}` }),
  };
  const output = {
    type: "function_call_output",
    call_id: readCallId,
    output: result(0, markdown),
  };
  const receipt = checkDelivery({
    requests: [initial, { input: [...initial.input, called, output] }],
    scenario: "natural-review",
    prompt: removalPrompt,
    skillPath,
    skill,
  });

  assert.equal(receipt.initialSkillBody, null);
  assert.equal(receipt.scriptedChoice, "read-skill");
  assert.equal(receipt.skillRead.outcome, "read");
});

test("records absence when neither inventory nor expansion offers the removed skill", () => {
  const removed = request({ prompt: removalPrompt });

  const proof = checkDelivery({
    requests: [removed],
    skillPath,
    prompt: removalPrompt,
    scenario: "absent",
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
        checkDelivery({
          requests: [offered],
          skillPath,
          prompt: removalPrompt,
          scenario: "absent",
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
      checkDelivery({
        requests: [delivery, changed],
        skillPath,
        prompt,
        scenario,
        skill,
      }),
    /linked Codex read/u,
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
        checkDelivery({
          requests: [first, second],
          skillPath,
          prompt,
          scenario,
          skill,
        }),
      /initial Codex message transcript|linked Codex read/u,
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
      checkDelivery({
        requests: [delivery, { input: [...delivery.input, changed, reply] }],
        skillPath,
        prompt,
        scenario,
        skill,
      }),
    /linked Codex read/u,
  );
});

for (const [field, changed] of [
  ["cache key", { prompt_cache_key: installationId }],
  [
    "session ID",
    {
      client_metadata: {
        ...envelope.client_metadata,
        session_id: installationId,
      },
    },
  ],
  [
    "context window",
    {
      client_metadata: {
        ...envelope.client_metadata,
        "x-codex-turn-metadata": envelope.client_metadata[
          "x-codex-turn-metadata"
        ].replace(contextWindowId, installationId),
      },
    },
  ],
] as const) {
  test(`rejects a changed Codex ${field} even when the messages and call IDs match`, () => {
    const next = { ...followUp(result(0, reference)), ...changed };
    assert.throws(
      () =>
        checkDelivery({
          requests: [delivery, next],
          prompt,
          skillPath,
          scenario,
        }),
      /launched native turn/u,
    );
  });
}

test("rejects a Codex request whose identity does not match the launched thread", () => {
  assert.throws(
    () =>
      codexSkillDelivery({
        requests: [
          { ...request({ prompt: summaryPrompt, inventoryItem }), ...envelope },
        ],
        scenario: "summary",
        prompt: summaryPrompt,
        skillPath,
        skill,
        threadId: installationId,
        project,
      }),
    /launched native turn/u,
  );
});

test("rejects the bare removed Codex skill body", () => {
  const removed = request({ prompt: removalPrompt });
  const first = removed.input[0];
  assert.ok(first);
  first.content.push({ type: "input_text", text: markdown });

  assert.throws(
    () =>
      checkDelivery({
        requests: [removed],
        prompt: removalPrompt,
        skillPath,
        scenario: "absent",
      }),
    /offered the removed project skill/u,
  );
});

test("rejects tool material inside a Codex developer message", () => {
  const summary = request({ prompt: summaryPrompt, inventoryItem });
  const [first, ...rest] = summary.input;
  assert.ok(first);
  const malformed = {
    input: [
      {
        ...first,
        content: [...first.content, { type: "tool_use", id: "unexpected" }],
      },
      ...rest,
    ],
  };

  assert.throws(
    () =>
      checkDelivery({
        requests: [malformed],
        prompt: summaryPrompt,
        skillPath,
        scenario: "summary",
      }),
    /initial Codex message transcript/u,
  );
});

for (const scenario of ["summary", "absent", "natural-review"] as const) {
  test(`rejects the Codex skill body split across adjacent blocks in ${scenario}`, () => {
    const initial =
      scenario === "absent"
        ? request({ prompt: summaryPrompt })
        : request({ prompt: summaryPrompt, inventoryItem });
    const first = initial.input[0];
    assert.ok(first);
    const split = markdown.indexOf("basket");
    first.content.push(
      { type: "input_text", text: markdown.slice(0, split) },
      { type: "input_text", text: markdown.slice(split) },
    );
    const requests =
      scenario === "natural-review"
        ? [
            initial,
            followUp(result(0, markdown), readCallId, initial, skillPath),
          ]
        : [initial];

    assert.throws(
      () =>
        checkDelivery({ requests, scenario, prompt: summaryPrompt, skillPath }),
      /offered the removed|before the scripted choice/u,
    );
  });
}

test("keeps Codex's catalog and skill inventory messages distinct", () => {
  const acrossMessages = "evidence.<skills_instructions>";
  const receipt = checkDelivery({
    requests: [request({ prompt: summaryPrompt })],
    scenario: "absent",
    prompt: summaryPrompt,
    skillPath,
    skill: { ...skill, body: acrossMessages },
  });

  assert.equal(receipt.skill, "absent");
});

for (const [name, text] of [
  [
    "extra embedded text",
    environment.replace(
      "</environment_context>",
      "Extra fixture text.\n</environment_context>",
    ),
  ],
  ["an unrelated project", environment.replaceAll(project, "/work/beta")],
  ["a writable root", environment.replace('access="read"', 'access="write"')],
] as const) {
  test(`rejects ${name} in the Codex environment`, () => {
    const initial = request({ prompt: summaryPrompt, inventoryItem });
    const location = initial.input.find(({ role }) => role === "user");
    const context = location?.content[0];
    assert.ok(context);
    context.text = text;

    assert.throws(
      () =>
        checkDelivery({
          requests: [initial],
          scenario: "summary",
          prompt: summaryPrompt,
          skillPath,
        }),
      /native Codex environment/u,
    );
  });
}

test("allows a different valid UTC date in the same Codex environment", () => {
  const initial = request({ prompt: summaryPrompt, inventoryItem });
  const context = initial.input.find(({ role }) => role === "user")?.content[0];
  assert.ok(context);
  context.text = environment.replace("2026-12-27", "2027-01-02");

  const receipt = checkDelivery({
    requests: [initial],
    scenario: "summary",
    prompt: summaryPrompt,
    skillPath,
  });

  assert.equal(receipt.scriptedChoice, "terminal-reply");
});

for (const [name, text] of [
  [
    "workspace write",
    readOnlyPermissions.replace(
      "is `read-only`: The sandbox only permits reading files.",
      "is `workspace-write`: The sandbox permits writing files.",
    ),
  ],
  [
    "a different approval policy",
    readOnlyPermissions.replace("currently never", "currently on-request"),
  ],
  [
    "extra wrapped text",
    readOnlyPermissions.replace(
      "</permissions instructions>",
      "Extra fixture text.\n</permissions instructions>",
    ),
  ],
] as const) {
  test(`rejects ${name} in Codex permission evidence`, () => {
    const initial = request({ prompt: summaryPrompt });
    const permissions = initial.input[1]?.content[1];
    assert.ok(permissions);
    permissions.text = text;

    assert.throws(
      () =>
        checkDelivery({
          requests: [initial],
          scenario: "absent",
          prompt: summaryPrompt,
          skillPath,
        }),
      /permission evidence does not match the read-only launch/u,
    );
  });
}

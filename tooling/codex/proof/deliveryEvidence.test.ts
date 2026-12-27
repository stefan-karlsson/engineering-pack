import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { test } from "node:test";
import {
  createDeliveryVerifier,
  type Sandbox,
  verifyDelivery as verifyNativeDelivery,
} from "./deliveryEvidence.ts";
import { callId, patch, terminalText, writeTarget } from "./endpoint.ts";

const inventory =
  "Imaginary greenhouse catalog: count sprouts and label seed trays.";

function permissionFrame(sandbox: Sandbox) {
  return [
    "Garden fixture grant sheet",
    `Fixture sandbox: ${sandbox}.`,
    "Fixture approvals: deny all requests.",
    "Fixture network: local access only.",
    sandbox === "workspace-write"
      ? "Fixture roots: temporary space and the garden."
      : "Fixture roots: none.",
    "End garden fixture grant sheet",
  ].join("\n");
}

const verifyDelivery = createDeliveryVerifier({
  inventory: hash("sha256", inventory),
  permissions: {
    "read-only": hash("sha256", permissionFrame("read-only")),
    "workspace-write": hash("sha256", permissionFrame("workspace-write")),
  },
});

function fixture(sandbox: Sandbox, date = "2026-12-26", session = 1) {
  const prompt = "$review-change pinned input";
  const skill = "Complete fixture skill.\n";
  const frame = `<skill>\n<name>review-change</name>\n<path>/work/.agents/skills/review-change/SKILL.md</path>\n${skill}\n</skill>`;
  const writable = sandbox === "workspace-write";
  const permissions = permissionFrame(sandbox);
  const writableEntries = writable
    ? '<entry access="write"><path>/work</path></entry><entry access="write"><special>:slash_tmp</special></entry><entry access="write"><special>:tmpdir</special></entry><entry access="read"><path>/work/.git</path></entry><entry access="read"><path>/work/.agents</path></entry><entry access="read"><path>/work/.codex</path></entry><entry access="read"><path>/work/.aws</path></entry>'
    : "";
  const environment = `<environment_context>
  <cwd>/work</cwd>
  <shell>bash</shell>
  <current_date>${date}</current_date>
  <timezone>Etc/UTC</timezone>
  <filesystem><workspace_roots><root>/work</root></workspace_roots><permission_profile type="managed"><file_system type="restricted"><entry access="read"><special>:root</special></entry>${writableEntries}</file_system></permission_profile></filesystem>
</environment_context>`;
  const input = [
    message(1, "developer", "Use the supplied evidence."),
    message(2, "developer", inventory, permissions),
    message(3, "user", environment),
    message(4, "user", prompt),
    message(5, "user", frame),
  ] as const;
  const call = {
    type: "custom_tool_call",
    id: "fixture_patch",
    call_id: callId,
    name: "apply_patch",
    input: patch,
  };
  const output = {
    type: "custom_tool_call_output",
    id: "ctco_00000000-0000-4000-8000-000000000050",
    call_id: callId,
    output: writable ? "Exit code: 1\n" : "Denied.",
  };
  const write = {
    id: "write_1",
    type: "file_change",
    changes: [{ path: `/work/${writeTarget}`, kind: "add" }],
  };
  const threadId = uuid(session, 10);
  const turnId = uuid(session, 20);
  const installationId = uuid(session, 30);
  const contextWindowId = uuid(session, 40);
  const windowId = `${threadId}:0`;
  const events = [
    { type: "thread.started", thread_id: threadId },
    { type: "turn.started" },
    ...(writable
      ? [
          { type: "item.started", item: { ...write, status: "in_progress" } },
          { type: "item.completed", item: { ...write, status: "failed" } },
        ]
      : []),
    {
      type: "item.completed",
      item: { type: "agent_message", id: "terminal", text: terminalText },
    },
    { type: "turn.completed", usage: { input_tokens: 80, output_tokens: 10 } },
  ];
  const envelope = {
    model: "fixture",
    stream: true,
    tools: [{ type: "custom", name: "apply_patch" }],
    tool_choice: "auto",
    parallel_tool_calls: true,
    reasoning: { summary: "auto" },
    store: false,
    include: ["reasoning.encrypted_content"],
    prompt_cache_key: threadId,
    client_metadata: {
      "x-codex-installation-id": installationId,
      "x-codex-window-id": windowId,
      session_id: threadId,
      thread_id: threadId,
      turn_id: turnId,
      root_turn_id: turnId,
      "x-codex-turn-metadata": JSON.stringify({
        installation_id: installationId,
        session_id: threadId,
        thread_id: threadId,
        turn_id: turnId,
        root_turn_id: turnId,
        window_id: windowId,
        window_number: 0,
        context_window_id: contextWindowId,
        sandbox: "seccomp",
        sandbox_mode: sandbox,
      }),
    },
  };
  const requests = [
    { ...envelope, input },
    { ...envelope, input: [...input, call, output] },
  ] as const;
  const result = { status: 0, stdout: toJsonLines(events) };
  return {
    sandbox,
    threadId,
    prompt,
    skill,
    requests,
    result,
    events,
    call,
    output,
    input,
    problems: [],
  };
}

function uuid(session: number, entry: number) {
  const suffix = String(session * 100 + entry).padStart(12, "0");
  return `00000000-0000-4000-8000-${suffix}`;
}

function message(index: number, role: string, ...texts: readonly string[]) {
  return {
    type: "message",
    id: `msg_00000000-0000-4000-8000-00000000000${index}`,
    role,
    content: texts.map((text) => ({ type: "input_text", text })),
  };
}

function withBothTurns(
  sample: ReturnType<typeof fixture>,
  messages: readonly unknown[],
) {
  const [first, second] = sample.requests;
  return {
    ...sample,
    requests: [
      { ...first, input: messages },
      { ...second, input: [...messages, sample.call, sample.output] },
    ],
  };
}

function toJsonLines(events: readonly unknown[]) {
  return events.map((event) => JSON.stringify(event)).join("\n");
}

for (const sandbox of ["read-only", "workspace-write"] as const) {
  test(`ordered ${sandbox} events prove the exact delivered input and linked call`, () => {
    const evidence = verifyDelivery(fixture(sandbox));
    assert.equal(evidence.kind, "verified");
    assert.equal(evidence.launch.observedSandbox, sandbox);
    assert.equal(evidence.launch.observedApprovalPolicy, "never");
  });
}

test("failed, malformed, missing or unordered terminal events cannot prove delivery", () => {
  const input = fixture("read-only");
  const variants = [
    { ...input.result, status: 1 },
    { ...input.result, stdout: `${input.result.stdout}\nnot JSON` },
    { ...input.result, stdout: toJsonLines(input.events.toReversed()) },
    { ...input.result, stdout: toJsonLines(input.events.slice(0, -1)) },
    {
      ...input.result,
      stdout: toJsonLines([...input.events, { type: "turn.failed" }]),
    },
    {
      ...input.result,
      stdout: toJsonLines(
        input.events.map((event) =>
          event.type === "item.completed"
            ? { type: "item.completed", note: terminalText }
            : event,
        ),
      ),
    },
  ];
  for (const result of variants) {
    assert.equal(verifyDelivery({ ...input, result }).kind, "unverified");
  }
});

test("unexpected calls, mismatched result linkage and inconsistent launch permissions are rejected", () => {
  const input = fixture("read-only");
  const badSecond = [
    [
      ...input.input,
      { ...input.call, input: "Different patch." },
      input.output,
    ],
    [...input.input, input.call, { ...input.output, call_id: "other" }],
    [...input.input, input.call, input.output, input.output],
    [...input.input, input.output, input.call],
  ];
  for (const changed of badSecond) {
    const requests = [
      input.requests[0],
      { ...input.requests[1], input: changed },
    ];
    assert.equal(verifyDelivery({ ...input, requests }).kind, "unverified");
  }
  const wrongMode = fixture("workspace-write");
  assert.equal(
    verifyDelivery({ ...input, requests: wrongMode.requests }).kind,
    "unverified",
  );
  const conflicting = [
    wrongMode.requests[0],
    {
      ...wrongMode.requests[1],
      input: [
        ...wrongMode.input,
        wrongMode.call,
        { ...wrongMode.output, output: "Exit code: 0\n" },
      ],
    },
  ];
  assert.equal(
    verifyDelivery({ ...wrongMode, requests: conflicting }).kind,
    "unverified",
  );
});

for (const sandbox of ["read-only", "workspace-write"] as const) {
  test(`${sandbox} rejects contradictory permissions and context even in both turns`, () => {
    const sample = fixture(sandbox);
    const [catalog, developer, context, prompt, skill] = sample.input;
    const permission = developer.content.at(1)?.text;
    assert.ok(permission);
    const otherMode = sandbox === "read-only" ? "workspace-write" : "read-only";
    const other = fixture(otherMode);
    const withPermission = (line: string) =>
      withBothTurns(sample, [
        catalog,
        message(
          2,
          "developer",
          inventory,
          permission.replace(
            "\nEnd garden fixture grant sheet",
            `\n${line}\nEnd garden fixture grant sheet`,
          ),
        ),
        context,
        prompt,
        skill,
      ]);

    const cases = {
      conflictingApproval: withPermission(
        "Fixture approvals: ask the gardener.",
      ),
      repeatedApproval: withPermission("Fixture approvals: deny all requests."),
      conflictingSandbox: withPermission(`Fixture sandbox: ${otherMode}.`),
      conflictingNetwork: withPermission("Fixture network: unrestricted."),
      repeatedRoots: withPermission(
        "Fixture roots: temporary space and the garden.",
      ),
      duplicateDeclaration: withBothTurns(sample, [
        catalog,
        message(2, "developer", inventory, permission, permission),
        context,
        prompt,
        skill,
      ]),
      wrongFilesystemProfile: withBothTurns(sample, [
        catalog,
        developer,
        other.input[2],
        prompt,
        skill,
      ]),
      wrongTelemetryMode: {
        ...sample,
        requests: sample.requests.map((request) => ({
          ...request,
          client_metadata: other.requests[0].client_metadata,
        })),
      },
      duplicateTelemetryMode: {
        ...sample,
        requests: sample.requests.map((request) => ({
          ...request,
          client_metadata: {
            ...request.client_metadata,
            "x-codex-turn-metadata": request.client_metadata[
              "x-codex-turn-metadata"
            ].replace("{", `{"sandbox_mode":"${otherMode}",`),
          },
        })),
      },
    };
    for (const [name, evidence] of Object.entries(cases)) {
      assert.equal(verifyDelivery(evidence).kind, "unverified", name);
    }
  });

  test(`${sandbox} rejects unsupported ordered message shapes on both turns`, () => {
    const sample = fixture(sandbox);
    const [catalog, developer, context, prompt, skill] = sample.input;
    const cases = {
      extraMessage: [...sample.input, message(6, "user", "Unexpected input.")],
      extraPromptBlock: [
        catalog,
        developer,
        context,
        message(4, "user", sample.prompt, "Unexpected input."),
        skill,
      ],
      extraDeveloperBlock: [
        catalog,
        {
          ...developer,
          content: [
            ...developer.content,
            { type: "input_text", text: "Unexpected input." },
          ],
        },
        context,
        prompt,
        skill,
      ],
      missingEnvironment: [catalog, developer, prompt, skill],
      missingCatalog: [developer, context, prompt, skill],
      missingPrompt: [catalog, developer, context, skill],
      missingSkill: [catalog, developer, context, prompt],
      reorderedDeveloper: [developer, catalog, context, prompt, skill],
      reorderedUser: [catalog, developer, context, skill, prompt],
      duplicateMessageId: [
        catalog,
        developer,
        context,
        prompt,
        { ...skill, id: prompt.id },
      ],
      malformedId: [
        catalog,
        developer,
        context,
        prompt,
        { ...skill, id: "fake" },
      ],
      extraMessageField: [
        catalog,
        developer,
        context,
        prompt,
        { ...skill, data: "Unexpected input." },
      ],
      extraContentField: [
        catalog,
        developer,
        context,
        {
          ...prompt,
          content: [
            {
              type: "input_text",
              text: sample.prompt,
              data: "Unexpected input.",
            },
          ],
        },
        skill,
      ],
      malformedContent: [
        catalog,
        developer,
        context,
        { ...prompt, content: null },
        skill,
      ],
      unrecognizedContent: [
        catalog,
        developer,
        context,
        { ...prompt, content: [{ type: "input_image", text: sample.prompt }] },
        skill,
      ],
      modifiedCatalog: [
        message(1, "developer", "Different catalog."),
        developer,
        context,
        prompt,
        skill,
      ],
      modifiedInventory: [
        catalog,
        {
          ...developer,
          content: [
            { type: "input_text", text: `${inventory}\nUnexpected skill.` },
            developer.content[1],
          ],
        },
        context,
        prompt,
        skill,
      ],
      malformedDate: [...fixture(sandbox, "2026-02-29").input],
    };
    for (const [name, messages] of Object.entries(cases)) {
      assert.equal(
        verifyDelivery(withBothTurns(sample, messages)).kind,
        "unverified",
        name,
      );
    }
    const extraInstructions = sample.requests.map((request) => ({
      ...request,
      instructions: "Unexpected review input.",
    }));
    assert.equal(
      verifyDelivery({ ...sample, requests: extraInstructions }).kind,
      "unverified",
    );
  });
}

test("a valid different UTC date and fresh message IDs are supported", () => {
  const sample = fixture("read-only", "2024-02-29");
  const messages = sample.input.map((item, index) => ({
    ...item,
    id: `msg_00000000-0000-4000-8000-00000000001${index}`,
  }));
  assert.equal(
    verifyDelivery(withBothTurns(sample, messages)).kind,
    "verified",
  );
});

test("the production verifier refuses the invented inventory and grant sheet", () => {
  const sample = fixture("read-only");
  assert.equal(verifyDelivery(sample).kind, "verified");
  assert.equal(verifyNativeDelivery(sample).kind, "unverified");
});

for (const sandbox of ["read-only", "workspace-write"] as const) {
  test(`${sandbox} binds both exchanges and terminal events to one session`, () => {
    const original = fixture(sandbox);
    const alternate = fixture(sandbox, "2024-02-29", 2);

    for (const sample of [original, alternate]) {
      const delivery = verifyDelivery(sample);
      assert.equal(delivery.kind, "verified");
      assert.equal(delivery.threadId, sample.threadId);
    }
    assert.notEqual(original.threadId, alternate.threadId);
    assert.equal(
      verifyDelivery({ ...original, result: alternate.result }).kind,
      "unverified",
      "complete terminal events from another session",
    );
    const mixedFollowup = {
      ...original.requests[1],
      client_metadata: alternate.requests[1].client_metadata,
      prompt_cache_key: alternate.requests[1].prompt_cache_key,
    };
    assert.equal(
      verifyDelivery({
        ...original,
        requests: [original.requests[0], mixedFollowup],
      }).kind,
      "unverified",
      "follow-up metadata and cache key from another session",
    );
  });

  test(`${sandbox} rejects independent changes and missing identity fields in either request`, () => {
    const original = fixture(sandbox);
    const alternate = fixture(sandbox, "2024-02-29", 2);
    const metadataKey = "x-codex-turn-metadata";
    for (const requestIndex of [0, 1] as const) {
      const request = original.requests[requestIndex];
      const other = alternate.requests[requestIndex];
      const verifyChange = (
        fields: Record<string, unknown>,
        description: string,
      ) => {
        const requests = original.requests.map((item, index) =>
          index === requestIndex ? fields : item,
        );
        assert.equal(
          verifyDelivery({ ...original, requests }).kind,
          "unverified",
          description,
        );
      };
      const { prompt_cache_key: _cacheKey, ...withoutCache } = request;
      verifyChange(
        withoutCache,
        `missing cache key in request ${requestIndex}`,
      );
      verifyChange(
        { ...request, prompt_cache_key: other.prompt_cache_key },
        `changed cache key in request ${requestIndex}`,
      );

      for (const field of Object.keys(request.client_metadata)) {
        const metadata: Record<string, string> = { ...request.client_metadata };
        delete metadata[field];
        verifyChange(
          { ...request, client_metadata: metadata },
          `missing outer ${field} in request ${requestIndex}`,
        );
        const otherMetadata: Record<string, string> = {
          ...other.client_metadata,
        };
        verifyChange(
          {
            ...request,
            client_metadata: {
              ...request.client_metadata,
              [field]: otherMetadata[field],
            },
          },
          `changed outer ${field} in request ${requestIndex}`,
        );
      }

      const turn: Record<string, unknown> = JSON.parse(
        request.client_metadata[metadataKey],
      );
      const alternateTurn: Record<string, unknown> = JSON.parse(
        other.client_metadata[metadataKey],
      );
      for (const field of Object.keys(turn).filter(
        (name) => name.endsWith("_id") || name === "window_number",
      )) {
        const missing = { ...turn };
        delete missing[field];
        const changed = {
          ...turn,
          [field]: field === "window_number" ? 1 : alternateTurn[field],
        };
        for (const [description, embedded] of [
          ["missing", missing],
          ["changed", changed],
        ] as const) {
          verifyChange(
            {
              ...request,
              client_metadata: {
                ...request.client_metadata,
                [metadataKey]: JSON.stringify(embedded),
              },
            },
            `${description} nested ${field} in request ${requestIndex}`,
          );
        }
      }
    }
  });
}

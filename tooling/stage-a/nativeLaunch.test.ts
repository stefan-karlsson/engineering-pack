import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { test } from "node:test";
import type { Request } from "../claude/proof/endpoint.ts";
import { terminalText } from "../codex/proof/endpoint.ts";
import {
  readClaudeLaunch,
  readCodexLaunch,
  verifyCodexCommand,
} from "./nativeLaunch.ts";

const sessionId = "00000000-0000-4000-8000-000000000001";
const project = "/work/alpha";
const path = `${project}/.agents/skills/review-change/SKILL.md`;
const command = `/bin/bash -lc 'cat ${path}'`;
const output = "Fixture result.\n";
const call = {
  type: "tool_use",
  id: "fixture_skill",
  name: "Skill",
  input: { skill: "review-change" },
};
const linkedResult = {
  type: "tool_result",
  tool_use_id: call.id,
  content: "Launching skill: review-change",
};

function jsonl(events: readonly object[]) {
  return events.map((event) => JSON.stringify(event)).join("\n");
}

test("rejects a Claude wire result that disagrees with the launched client's events", () => {
  const assistant = { role: "assistant", content: [call] };
  const stdout = jsonl(
    [
      {
        type: "system",
        subtype: "init",
        cwd: project,
        permissionMode: "default",
      },
      { type: "assistant", message: assistant },
      { type: "user", message: { role: "user", content: [linkedResult] } },
      {
        type: "assistant",
        message: {
          role: "assistant",
          content: [{ type: "text", text: terminalText }],
        },
      },
      {
        type: "result",
        subtype: "success",
        is_error: false,
        result: terminalText,
      },
    ].map((event) => ({ ...event, session_id: sessionId })),
  );
  const initial: Request = {
    messages: [{ role: "user", content: "Review this change." }],
  };
  const followUp: Request = {
    messages: [
      ...initial.messages,
      assistant,
      {
        role: "user",
        content: [{ ...linkedResult, content: "Substituted result." }],
      },
    ],
  };

  assert.throws(
    () => readClaudeLaunch({ stdout, project, requests: [initial, followUp] }),
    /native events conflict/u,
  );
});

test("rejects a Codex wire result that disagrees with the launched command", () => {
  const item = { id: "item_0", type: "command_execution", command };
  const stdout = jsonl([
    { type: "thread.started", thread_id: sessionId },
    { type: "turn.started" },
    {
      type: "item.started",
      item: {
        ...item,
        exit_code: null,
        status: "in_progress",
        aggregated_output: "",
      },
    },
    {
      type: "item.completed",
      item: {
        ...item,
        exit_code: 0,
        status: "completed",
        aggregated_output: output,
      },
    },
    {
      type: "item.completed",
      item: { type: "agent_message", text: terminalText },
    },
    { type: "turn.completed" },
  ]);
  const launch = readCodexLaunch(stdout);
  const expected = {
    path,
    exitCode: 0,
    outputSha256: hash("sha256", "Different bytes."),
  };

  assert.throws(
    () => verifyCodexCommand({ command: launch.command, expected }),
    /native command conflicts/u,
  );
});

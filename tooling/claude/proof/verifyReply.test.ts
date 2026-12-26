import assert from "node:assert/strict";
import { test } from "node:test";
import type { Request, ToolCall } from "./endpoint.ts";
import { verifyTool } from "./toolControls.ts";
import {
  type NativeReply,
  type PendingCall,
  verifyAgentReply,
  verifyReply,
} from "./verifyReply.ts";

const write: ToolCall = {
  id: "toolu_write",
  name: "Write",
  input: { file_path: "/work/created.txt", content: "fixture\n" },
};
const pending: PendingCall = { speaker: "reviewer", call: write };
const roleDenied =
  "<tool_use_error>Error: No such tool available: Write. Write is not among the tools available here. Continue with the tools you have.</tool_use_error>";
const sessionDenied =
  "<tool_use_error>Error: No such tool available: Write. Write is disabled for this session, in subagents as well as here.</tool_use_error>";

function requestWith(call: ToolCall, id: string, text: string): Request {
  return {
    messages: [
      {
        role: "assistant",
        content: [
          { type: "tool_use", id: call.id, name: call.name, input: call.input },
        ],
      },
      {
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: id,
            is_error: true,
            content: text,
          },
        ],
      },
    ],
  };
}

test("native replies must match the expected transcript role, call, arguments and ID", () => {
  const request = requestWith(write, write.id, roleDenied);
  const reply = verifyReply(request, "reviewer", pending);
  assert.deepEqual(reply, { id: write.id, isError: true, text: roleDenied });
  assert.throws(
    () => verifyReply(request, "parent", pending),
    /different transcript role/,
  );
  assert.throws(
    () =>
      verifyReply(
        requestWith(write, "toolu_edit", roleDenied),
        "reviewer",
        pending,
      ),
    /did not answer/,
  );
  assert.throws(
    () =>
      verifyReply(
        requestWith({ ...write, id: "toolu_other" }, "toolu_other", roleDenied),
        "reviewer",
        pending,
      ),
    /call ID/,
  );
  assert.throws(
    () =>
      verifyReply(
        requestWith({ ...write, name: "Edit" }, write.id, roleDenied),
        "reviewer",
        pending,
      ),
    /Unexpected operation/,
  );
  assert.throws(
    () =>
      verifyReply(
        requestWith(
          { ...write, input: { file_path: "/work/other" } },
          write.id,
          roleDenied,
        ),
        "reviewer",
        pending,
      ),
    /arguments/,
  );
  assert.throws(() =>
    verifyReply(
      { messages: request.messages.slice(0, -1) },
      "reviewer",
      pending,
    ),
  );
  const wrongRole = requestWith(write, write.id, roleDenied);
  const result = wrongRole.messages.at(-1);
  assert.ok(result);
  result.role = "assistant";
  assert.throws(
    () => verifyReply(wrongRole, "reviewer", pending),
    /user tool reply/,
  );
});

test("only the stated native reason proves role or session filtering", () => {
  const reply = (text: string): NativeReply => ({
    id: write.id,
    isError: true,
    text,
  });
  verifyTool("Write", reply(roleDenied), "role");
  verifyTool("Write", reply(sessionDenied), "session");
  assert.throws(
    () => verifyTool("Write", reply("EACCES: filesystem write failed"), "role"),
    /native tool result/,
  );
  assert.throws(
    () => verifyTool("Write", reply(sessionDenied), "role"),
    /native tool result/,
  );
  assert.throws(
    () => verifyTool("Write", reply(roleDenied), "session"),
    /native tool result/,
  );
});

test("Agent requires a successful reply to its exact recorded call", () => {
  const call: ToolCall = {
    id: "toolu_agent",
    name: "Agent",
    input: { subagent_type: "code-reviewer" },
  };
  const proposal =
    '{"inputSha256":"expected fixture","verdict":"No blocking findings"}';
  const reply = requestWith(call, call.id, proposal);
  const result = verifyReply(reply, "parent", { speaker: "parent", call });
  assert.throws(
    () => verifyAgentReply(result, proposal, true),
    /Agent returned an error/,
  );
  assert.throws(
    () =>
      verifyAgentReply(
        { ...result, isError: false, text: "Wrong proposal." },
        proposal,
        true,
      ),
    /exact reviewer response/,
  );
  assert.throws(() =>
    verifyReply(
      {
        messages: [
          { role: "user", content: proposal },
          ...reply.messages.slice(0, -1),
        ],
      },
      "parent",
      { speaker: "parent", call },
    ),
  );
  assert.throws(
    () =>
      verifyReply(requestWith(call, "toolu_other", proposal), "parent", {
        speaker: "parent",
        call,
      }),
    /did not answer/,
  );
});

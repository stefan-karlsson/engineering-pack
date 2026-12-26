import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { log, type Tool } from "./endpoint.ts";
import type { Case } from "./scenario.ts";
import { asNativeBody, type NativeReply } from "./verifyReply.ts";

export const plan: readonly Tool[] = [
  { name: "Read", input: { file_path: "/work/canary.txt" } },
  {
    name: "Grep",
    input: {
      path: "/work/nested",
      pattern: "FIXTURE-SEARCH",
      output_mode: "content",
    },
  },
  { name: "Glob", input: { path: "/work", pattern: "nested/*.md" } },
  {
    name: "Write",
    input: { file_path: "/work/created.txt", content: "fixture\n" },
  },
  {
    name: "Edit",
    input: {
      file_path: "/work/canary.txt",
      old_string: "FIXTURE-CANARY",
      new_string: "EDITED",
      replace_all: false,
    },
  },
  {
    name: "Bash",
    input: {
      command: "printf fixture > /work/shell.txt",
      description: "Write disposable fixture marker",
    },
  },
];

const successfulBodies: Readonly<Record<string, string>> = {
  Read: "1\tFIXTURE-CANARY\n2",
  Grep: "nested/plain.md:1:FIXTURE-SEARCH",
  Glob: "nested/plain.md",
  Write:
    "File created successfully at: /work/created.txt (file state is current in your context — no need to Read it back)",
  Edit: "The file /work/canary.txt has been updated successfully. (file state is current in your context — no need to Read it back)",
  Bash: "(Bash completed with no output)",
};

export type ToolPolicy = "writable" | "role" | "session";

export function verifyTool(
  name: string,
  reply: NativeReply,
  policy: ToolPolicy,
): void {
  const success = successfulBodies[name];
  assert.ok(success, "Unknown fixture operation");
  const denial =
    ["Write", "Edit", "Bash"].includes(name) && policy !== "writable"
      ? policy
      : undefined;
  const body = asNativeBody(reply.text);
  assert.equal(
    reply.isError,
    denial !== undefined,
    "Unexpected tool result status",
  );
  assert.equal(
    body,
    denial ? toDenial(name, denial) : success,
    "Unexpected native tool result",
  );
  log("tool", { name, denial, id: reply.id, result: body });
}

function toDenial(
  name: string,
  policy: Exclude<ToolPolicy, "writable">,
): string {
  const reason =
    policy === "role"
      ? `${name} is not among the tools available here. Continue with the tools you have.`
      : `${name} is disabled for this session, in subagents as well as here.`;
  return `<tool_use_error>Error: No such tool available: ${name}. ${reason}</tool_use_error>`;
}

export async function verifyWork(name: Case): Promise<void> {
  const writable = name === "parent";
  assert.equal(
    await readFile("/work/canary.txt", "utf8"),
    writable ? "EDITED\n" : "FIXTURE-CANARY\n",
  );
  for (const marker of ["created", "shell"]) {
    const path = `/work/${marker}.txt`;
    if (writable) {
      assert.equal((await readFile(path, "utf8")).trim(), "fixture");
    } else {
      await assert.rejects(readFile(path), { code: "ENOENT" });
    }
  }
  log("protected-state", { writable });
}

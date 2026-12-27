import { hash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import type { Request } from "../claude/proof/endpoint.ts";

const CacheControl = z.strictObject({ type: z.literal("ephemeral") });

const TextBlock = z.strictObject({
  type: z.literal("text"),
  text: z.string(),
  cache_control: CacheControl.optional(),
});

export const ClaudeToolResult = z.strictObject({
  type: z.literal("tool_result"),
  tool_use_id: z.string(),
  content: z.string(),
  is_error: z.boolean().optional(),
  cache_control: CacheControl.optional(),
});

const ClaudeToolCall = z.strictObject({
  type: z.literal("tool_use"),
  id: z.string(),
  name: z.string(),
  input: z.unknown(),
});

export function claudeText(content: NonNullable<Request["system"]>) {
  if (typeof content === "string") {
    return [content];
  }

  const parsed = z.array(TextBlock).safeParse(content);
  if (!parsed.success) {
    throw new Error("Unexpected tool material in the Claude text transcript.");
  }

  return parsed.data.map(({ text }) => text);
}

export function verifyClaudeReference(input: {
  readonly initial: Request | undefined;
  readonly followUp: Request | undefined;
  readonly callId: string;
  readonly expected: string;
  readonly referencePath: string;
}) {
  const { initial, followUp, callId, expected, referencePath } = input;
  const [assistant, user] = followingClaudeExchange({ initial, followUp });
  const calls =
    assistant?.role === "assistant" && Array.isArray(assistant.content)
      ? assistant.content
      : [];
  const call = ClaudeToolCall.safeParse(calls[0]).data;
  if (
    calls.length !== 1 ||
    call?.type !== "tool_use" ||
    call.name !== "Read" ||
    call.id !== callId ||
    !isDeepStrictEqual(call.input, { file_path: referencePath })
  ) {
    throw new Error(
      "Claude did not echo the issued Read call for the expected path.",
    );
  }

  const results =
    user?.role === "user" && Array.isArray(user.content) ? user.content : [];
  const result = ClaudeToolResult.safeParse(results[0]).data;
  if (
    results.length !== 1 ||
    result?.type !== "tool_result" ||
    result.tool_use_id !== call.id ||
    result.is_error
  ) {
    throw new Error("Missing a successful linked Claude Read result.");
  }

  // Read numbers every line, including the empty line after a trailing newline.
  const decoded = result.content
    .split("\n")
    .map((line, index) => {
      const prefix = `${index + 1}\t`;
      if (!line.startsWith(prefix)) {
        throw new Error("Unexpected Claude Read line framing.");
      }

      return line.slice(prefix.length);
    })
    .join("\n");
  if (decoded !== expected) {
    throw new Error("Claude did not return the exact reference bytes.");
  }

  return {
    outcome: "read",
    path: referencePath,
    callId: call.id,
    sha256: hash("sha256", decoded),
  } as const;
}

export function followingClaudeExchange(input: {
  readonly initial: Request | undefined;
  readonly followUp: Request | undefined;
}) {
  const { initial, followUp } = input;
  const preceding = initial?.messages;
  const messages = followUp?.messages;
  if (
    !preceding ||
    !messages ||
    messages.length !== preceding.length + 2 ||
    !isDeepStrictEqual(
      initial.system ? claudeText(initial.system) : [],
      followUp.system ? claudeText(followUp.system) : [],
    ) ||
    !isDeepStrictEqual(
      textTranscript(preceding),
      textTranscript(messages.slice(0, preceding.length)),
    )
  ) {
    throw new Error(
      "Missing the new Claude tool exchange after the preceding messages.",
    );
  }

  return messages.slice(preceding.length);
}

function textTranscript(messages: Request["messages"]) {
  // Claude may compress a single text block to a string on the next turn.
  return messages.map(({ role, content }) => ({
    role,
    text: claudeText(content),
  }));
}

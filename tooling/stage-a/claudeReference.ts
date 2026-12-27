import { hash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { type Request, textBlocks } from "../claude/proof/endpoint.ts";

export function verifyClaudeReference(input: {
  readonly initial: Request | undefined;
  readonly followUp: Request | undefined;
  readonly callId: string;
  readonly expected: string;
  readonly referencePath: string;
}) {
  const { initial, followUp, callId, expected, referencePath } = input;
  const preceding = initial?.messages;
  const messages = followUp?.messages;
  if (
    !preceding ||
    !messages ||
    messages.length !== preceding.length + 2 ||
    !isDeepStrictEqual(
      textTranscript(preceding),
      textTranscript(messages.slice(0, preceding.length)),
    )
  ) {
    throw new Error(
      "Missing the new Claude Read exchange after the preceding messages.",
    );
  }

  const [assistant, user] = messages.slice(preceding.length);
  const calls =
    assistant?.role === "assistant" && Array.isArray(assistant.content)
      ? assistant.content
      : [];
  const [call] = calls;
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
  const [result] = results;
  if (
    results.length !== 1 ||
    result?.type !== "tool_result" ||
    result.tool_use_id !== call.id ||
    typeof result.content !== "string" ||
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

function textTranscript(messages: Request["messages"]) {
  return messages.map(({ role, content }) => {
    if (
      typeof content !== "string" &&
      content.some(({ type, text }) => type !== "text" || text === undefined)
    ) {
      throw new Error(
        "Unexpected tool material in the preceding Claude messages.",
      );
    }

    // Claude may compress a single text block to a string on the next turn.
    return { role, text: textBlocks(content) };
  });
}

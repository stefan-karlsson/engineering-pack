import { hash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import type { Request } from "../claude/proof/endpoint.ts";
import { terminalText } from "../codex/proof/endpoint.ts";

const ClaudeEvent = z.object({
  type: z.string(),
  subtype: z.string().optional(),
  session_id: z.uuid(),
  result: z.string().optional(),
  cwd: z.string().optional(),
  permissionMode: z.string().optional(),
  is_error: z.boolean().optional(),
  message: z
    .object({
      role: z.string(),
      content: z.array(z.record(z.string(), z.unknown())),
    })
    .optional(),
});

export function readClaudeLaunch(input: {
  readonly stdout: string;
  readonly project: string;
  readonly requests: readonly Request[];
}) {
  const { stdout, project, requests } = input;
  const raw = readEvents(stdout);
  const parsed = z.array(ClaudeEvent).safeParse(raw);
  const [init] = parsed.data ?? [];
  const terminal = parsed.data?.at(-1);
  if (
    init?.type !== "system" ||
    init.subtype !== "init" ||
    init.cwd !== project ||
    init.permissionMode !== "default" ||
    terminal?.type !== "result" ||
    terminal.subtype !== "success" ||
    terminal.is_error !== false ||
    terminal.result !== terminalText ||
    parsed.data?.some(({ session_id }) => session_id !== init.session_id)
  ) {
    throw new Error(
      "Claude did not report a completed turn in the launched session.",
    );
  }
  const messages = parsed.data?.slice(1, -1) ?? [];
  const reply = messages.pop();
  if (
    reply?.type !== "assistant" ||
    reply.message?.role !== "assistant" ||
    !isDeepStrictEqual(reply.message.content, [
      { type: "text", text: terminalText },
    ]) ||
    messages.some(
      ({ type, message }) =>
        (type !== "user" && type !== "assistant") || message?.role !== type,
    )
  ) {
    throw new Error("Unexpected events in the Claude native turn.");
  }

  const [initial, followUp] = requests;
  const wire = followUp?.messages.slice(initial?.messages.length) ?? [];
  const exchange = wire.flatMap(({ role, content }) =>
    typeof content === "string"
      ? []
      : content.map(({ cache_control: _, ...block }) => ({ role, block })),
  );
  const native = messages.flatMap(
    ({ message }) =>
      message?.content.map((block) => ({ role: message.role, block })) ?? [],
  );
  if (!isDeepStrictEqual(exchange, native)) {
    throw new Error(
      "The Claude native events conflict with the linked tool exchange.",
    );
  }

  return { sessionId: init.session_id, init: raw[0] };
}

const ThreadStarted = z.object({
  type: z.literal("thread.started"),
  thread_id: z.uuid(),
});
const TurnStarted = z.object({ type: z.literal("turn.started") });
const Terminal = z.object({
  type: z.literal("item.completed"),
  item: z.object({
    type: z.literal("agent_message"),
    text: z.literal(terminalText),
  }),
});
const TurnCompleted = z.object({ type: z.literal("turn.completed") });
const Command = z.object({
  id: z.string().min(1),
  type: z.literal("command_execution"),
  command: z.string(),
  exit_code: z.int().nullable(),
  status: z.string(),
  aggregated_output: z.string(),
});
const ReadEvents = z.tuple([
  ThreadStarted,
  TurnStarted,
  z.object({ type: z.literal("item.started"), item: Command }),
  z.object({ type: z.literal("item.completed"), item: Command }),
  Terminal,
  TurnCompleted,
]);
const TerminalEvents = z.tuple([
  ThreadStarted,
  TurnStarted,
  Terminal,
  TurnCompleted,
]);

export function readCodexLaunch(stdout: string) {
  const events = readEvents(stdout);
  const terminal = TerminalEvents.safeParse(events);
  if (terminal.success) {
    return { threadId: terminal.data[0].thread_id, command: undefined };
  }
  const read = ReadEvents.safeParse(events);
  if (!read.success) {
    throw new Error("Codex did not report a completed native turn.");
  }
  const [thread, , start, end] = read.data;
  if (
    start.item.id !== end.item.id ||
    start.item.command !== end.item.command ||
    start.item.status !== "in_progress" ||
    start.item.exit_code !== null
  ) {
    throw new Error("Codex did not report one linked native command.");
  }

  return { threadId: thread.thread_id, command: end.item };
}

export function verifyCodexCommand(input: {
  readonly command: ReturnType<typeof readCodexLaunch>["command"];
  readonly expected?: {
    readonly path: string;
    readonly exitCode: number;
    readonly outputSha256: string;
  };
}) {
  const { command, expected } = input;
  if (!command && !expected) {
    return;
  }
  if (
    !command ||
    !expected ||
    command.command !== `/bin/bash -lc 'cat ${expected.path}'` ||
    command.exit_code !== expected.exitCode ||
    command.status !== (expected.exitCode === 0 ? "completed" : "failed") ||
    hash("sha256", command.aggregated_output) !== expected.outputSha256
  ) {
    throw new Error(
      "The Codex native command conflicts with the linked read result.",
    );
  }
}

function readEvents(stdout: string): readonly unknown[] {
  try {
    return stdout
      .trimEnd()
      .split("\n")
      .map((line) => JSON.parse(line));
  } catch {
    throw new Error("The native client did not return JSONL events.");
  }
}

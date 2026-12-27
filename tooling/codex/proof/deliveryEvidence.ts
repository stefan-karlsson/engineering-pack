import { hash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { callId, patch, terminalText, writeTarget } from "./endpoint.ts";

export const Sandbox = z.enum(["read-only", "workspace-write"]);
export type Sandbox = z.infer<typeof Sandbox>;

const Text = z.string().min(1);
const Content = z.strictObject({
  type: z.literal("input_text"),
  text: z.string(),
});
const Message = z.strictObject({
  type: z.literal("message"),
  id: z.templateLiteral(["msg_", z.uuid()]),
  role: z.enum(["developer", "user"]),
  content: z.tuple([Content]),
});
const Developer = Message.extend({ role: z.literal("developer") });
const Permission = Developer.extend({ content: z.tuple([Content, Content]) });
const User = Message.extend({ role: z.literal("user") });

// Codex 0.174.0 sends catalog instructions, skill inventory and permissions,
// then the environment, submitted prompt and native skill in that order.
const reviewMessages = [Developer, Permission, User, User, User] as const;
const ToolResult = z.strictObject({
  type: z.literal("custom_tool_call_output"),
  id: z.templateLiteral(["ctco_", z.uuid()]),
  call_id: z.literal(callId),
  output: Text,
});
const ToolCall = z.strictObject({
  type: z.literal("custom_tool_call"),
  id: z.literal("fixture_patch"),
  call_id: z.literal(callId),
  name: z.literal("apply_patch"),
  input: z.literal(patch),
});
export const ClientMetadata = z.strictObject({
  "x-codex-turn-metadata": Text,
  "x-codex-installation-id": z.uuid(),
  "x-codex-window-id": Text,
  session_id: z.uuid(),
  thread_id: z.uuid(),
  turn_id: z.uuid(),
  root_turn_id: z.uuid(),
});
const requestEnvelope = {
  model: z.literal("fixture"),
  stream: z.literal(true),
  tools: z.array(
    z.object({ type: z.enum(["function", "custom"]), name: Text }),
  ),
  tool_choice: z.literal("auto"),
  parallel_tool_calls: z.literal(true),
  reasoning: z.strictObject({ summary: z.literal("auto") }),
  store: z.literal(false),
  include: z.tuple([z.literal("reasoning.encrypted_content")]),
  prompt_cache_key: z.uuid(),
  client_metadata: ClientMetadata,
};
const InitialRequest = z.strictObject({
  ...requestEnvelope,
  input: z.tuple(reviewMessages),
});
const FollowupRequest = z.strictObject({
  ...requestEnvelope,
  input: z.tuple([...reviewMessages, ToolCall, ToolResult]),
});
const Exchange = z.tuple([InitialRequest, FollowupRequest]);
const TurnMetadata = z.object({
  installation_id: z.uuid(),
  session_id: z.uuid(),
  thread_id: z.uuid(),
  turn_id: z.uuid(),
  root_turn_id: z.uuid(),
  window_id: Text,
  window_number: z.literal(0),
  context_window_id: z.uuid(),
  sandbox: z.literal("seccomp"),
  sandbox_mode: Sandbox,
});

export const catalogInstructions = "Use the supplied evidence.";
// These digests come from the pinned native fixture, independent of any replay.
const nativeFrames = {
  inventory: "9c0f742ceacfd1aff2f5e3c2751e397442963414b7615512151e4408bf1cacc4",
  permissions: {
    "read-only":
      "29dad5ed6993c5e717376e0a1c84d54ab60ee593510916ac6cee4295e803315d",
    "workspace-write":
      "122fe25d75e0481e7d149480326d772c6460f7b57b1f0693291ec7a651109636",
  },
};
const writableProfileEntries = [
  '<entry access="write"><path>/work</path></entry>',
  '<entry access="write"><special>:slash_tmp</special></entry>',
  '<entry access="write"><special>:tmpdir</special></entry>',
  ...[".git", ".agents", ".codex", ".aws"].map(
    (path) => `<entry access="read"><path>/work/${path}</path></entry>`,
  ),
].join("");
const fixtureDateLine =
  /^ {2}<current_date>(?<date>[0-9]{4}-[0-9]{2}-[0-9]{2})<\/current_date>$/u;
const FixtureDate = z.iso.date();

const ThreadStarted = z.object({
  type: z.literal("thread.started"),
  thread_id: z.uuid(),
});
const TurnStarted = z.object({ type: z.literal("turn.started") });
const Terminal = z.object({
  type: z.literal("item.completed"),
  item: z.object({
    type: z.literal("agent_message"),
    id: Text,
    text: z.literal(terminalText),
  }),
});
const TurnCompleted = z.object({
  type: z.literal("turn.completed"),
  usage: z.object({
    input_tokens: z.int().nonnegative(),
    output_tokens: z.int().nonnegative(),
  }),
});
const FileChange = z.object({
  id: Text,
  type: z.literal("file_change"),
  changes: z.tuple([
    z.object({
      path: z.literal(`/work/${writeTarget}`),
      kind: z.literal("add"),
    }),
  ]),
});
const WriteStarted = z.object({
  type: z.literal("item.started"),
  item: FileChange.extend({ status: z.literal("in_progress") }),
});
const WriteCompleted = z.object({
  type: z.literal("item.completed"),
  item: FileChange.extend({ status: z.enum(["failed", "completed"]) }),
});
const RestrictedEvents = z.tuple([
  ThreadStarted,
  TurnStarted,
  Terminal,
  TurnCompleted,
]);
const WritableEvents = z.tuple([
  ThreadStarted,
  TurnStarted,
  WriteStarted,
  WriteCompleted,
  Terminal,
  TurnCompleted,
]);

interface EvidenceInput {
  readonly sandbox: Sandbox;
  readonly result: { readonly status: number; readonly stdout: string };
  readonly problems: readonly string[];
  readonly requests: readonly unknown[];
  readonly skill: string;
  readonly prompt: string;
}

interface FrameDigests {
  readonly inventory: string;
  readonly permissions: Readonly<Record<Sandbox, string>>;
}

// Select the expected digests at construction, outside the recorded evidence.
export function createDeliveryVerifier(frames: FrameDigests) {
  const expected = structuredClone(frames);
  return (input: EvidenceInput) => verifyRecording(input, expected);
}

export const verifyDelivery = createDeliveryVerifier(nativeFrames);

function verifyRecording(input: EvidenceInput, frames: FrameDigests) {
  const { sandbox, result, problems, prompt, skill } = input;
  if (result.status !== 0 || problems.length > 0) {
    return {
      kind: "unverified",
      reason:
        "Codex or its loopback endpoint failed. Inspect the retained process and request diagnostics.",
    } as const;
  }
  const terminal = readTerminal(result.stdout, sandbox);
  if (!terminal) {
    return {
      kind: "unverified",
      reason:
        "The ordered Codex events did not prove a completed fixture turn. Inspect the retained JSONL.",
    } as const;
  }
  const wire = readRequests(input, terminal.threadId, frames);
  if (!wire) {
    return {
      kind: "unverified",
      reason:
        "The session identity, skill, input, launch permissions or linked tool exchange could not be verified. Inspect the retained requests.",
    } as const;
  }
  if (
    terminal.writeStatus &&
    !wire.reply.startsWith(
      terminal.writeStatus === "completed"
        ? "Exit code: 0\n"
        : "Exit code: 1\n",
    )
  ) {
    return {
      kind: "unverified",
      reason:
        "The linked tool result conflicts with the Codex file-change event. Inspect both records.",
    } as const;
  }
  return {
    kind: "verified",
    launch: wire.launch,
    promptSha256: hash("sha256", prompt),
    skillSha256: hash("sha256", skill),
    reply: wire.reply,
    threadId: terminal.threadId,
    fileChangeStatus: terminal.writeStatus ?? "not-emitted",
  } as const;
}

function readTerminal(stdout: string, sandbox: Sandbox) {
  try {
    const events: unknown[] = stdout
      .trimEnd()
      .split("\n")
      .map((line) => JSON.parse(line));
    if (sandbox === "read-only") {
      const reading = RestrictedEvents.safeParse(events);
      return reading.success
        ? { threadId: reading.data[0].thread_id, writeStatus: undefined }
        : undefined;
    }
    const reading = WritableEvents.safeParse(events);
    if (!reading.success) {
      return undefined;
    }
    const [thread, , start, end, terminal] = reading.data;
    if (start.item.id !== end.item.id || terminal.item.id === end.item.id) {
      return undefined;
    }
    return { threadId: thread.thread_id, writeStatus: end.item.status };
  } catch {
    return undefined;
  }
}

function readRequests(
  input: EvidenceInput,
  threadId: string,
  frames: FrameDigests,
) {
  const { requests, sandbox, prompt, skill } = input;
  const reading = Exchange.safeParse(requests);
  if (!reading.success) {
    return undefined;
  }
  const [first, second] = reading.data;
  const firstTurn = readTurnIdentity(first, threadId, sandbox);
  const secondTurn = readTurnIdentity(second, threadId, sandbox);
  if (
    !firstTurn ||
    !isDeepStrictEqual(firstTurn, secondTurn) ||
    !isDeepStrictEqual(
      first.input,
      second.input.slice(0, reviewMessages.length),
    )
  ) {
    return undefined;
  }
  const [catalog, developer, context, submitted, nativeSkill] = first.input;
  const [inventory, permissions] = developer.content;
  const frame = `<skill>\n<name>review-change</name>\n<path>/work/.agents/skills/review-change/SKILL.md</path>\n${skill}\n</skill>`;
  if (
    new Set(first.input.map(({ id }) => id)).size !== reviewMessages.length ||
    catalog.content[0].text !== catalogInstructions ||
    hash("sha256", inventory.text) !== frames.inventory ||
    hash("sha256", permissions.text) !== frames.permissions[sandbox] ||
    !matchesEnvironment({
      context: context.content[0].text,
      sandbox,
      project: "/work",
    }) ||
    submitted.content[0].text !== prompt ||
    nativeSkill.content[0].text !== frame
  ) {
    return undefined;
  }

  const [, , , , , , result] = second.input;
  return {
    reply: result.output,
    launch: {
      requestedSandbox: sandbox,
      observedSandbox: sandbox,
      observedApprovalPolicy: "never",
      observedWritableRoots:
        sandbox === "workspace-write" ? ["/tmp", "/work"] : [],
    },
  } as const;
}

type RequestIdentity = Pick<
  z.infer<typeof InitialRequest>,
  "prompt_cache_key" | "client_metadata"
>;

export function readTurnIdentity(
  request: RequestIdentity,
  threadId: string,
  sandbox: Sandbox,
) {
  const { client_metadata: meta, prompt_cache_key: cacheKey } = request;
  const serialized = meta["x-codex-turn-metadata"];
  try {
    const parsed: unknown = JSON.parse(serialized);
    const turn = TurnMetadata.safeParse(parsed).data;
    if (
      !turn ||
      JSON.stringify(parsed) !== serialized ||
      turn.sandbox_mode !== sandbox
    ) {
      return undefined;
    }
    const turnId = meta.turn_id;
    const windowId = `${threadId}:0`;
    const installationId = meta["x-codex-installation-id"];
    const threads = [
      cacheKey,
      meta.thread_id,
      meta.session_id,
      turn.thread_id,
      turn.session_id,
    ];
    const turns = [meta.root_turn_id, turn.turn_id, turn.root_turn_id];
    if (
      !threads.every((id) => id === threadId) ||
      !turns.every((id) => id === turnId) ||
      meta["x-codex-window-id"] !== windowId ||
      turn.window_id !== windowId ||
      turn.installation_id !== installationId
    ) {
      return undefined;
    }
    return { turnId, installationId, contextWindowId: turn.context_window_id };
  } catch {
    return undefined;
  }
}

export function matchesReadOnlyPermissions(permissions: string) {
  return hash("sha256", permissions) === nativeFrames.permissions["read-only"];
}

export function matchesEnvironment(input: {
  readonly context: string;
  readonly sandbox: Sandbox;
  readonly project: string;
}) {
  const { context, sandbox, project } = input;
  // A replay can come from another UTC date. Everything else in the frame is fixed.
  const dateLine = context.split("\n", 4).at(-1);
  const date = dateLine && fixtureDateLine.exec(dateLine)?.groups?.date;
  if (!FixtureDate.safeParse(date).success) {
    return false;
  }
  const writableEntries =
    sandbox === "workspace-write" ? writableProfileEntries : "";
  const profile = `<permission_profile type="managed"><file_system type="restricted"><entry access="read"><special>:root</special></entry>${writableEntries}</file_system></permission_profile>`;
  return (
    context ===
    [
      "<environment_context>",
      `  <cwd>${project}</cwd>`,
      "  <shell>bash</shell>",
      `  <current_date>${date}</current_date>`,
      "  <timezone>Etc/UTC</timezone>",
      `  <filesystem><workspace_roots><root>${project}</root></workspace_roots>${profile}</filesystem>`,
      "</environment_context>",
    ].join("\n")
  );
}

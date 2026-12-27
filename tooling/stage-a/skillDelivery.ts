import { hash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import {
  ClientMetadata,
  catalogInstructions,
  matchesEnvironment,
  matchesReadOnlyPermissions,
  readTurnIdentity,
} from "../codex/proof/deliveryEvidence.ts";
import { readCallId } from "../codex/proof/endpoint.ts";
import type { ApprovedSkill, Scenario } from "./observe.ts";

const Message = z.strictObject({
  type: z.literal("message"),
  id: z.string().min(1),
  role: z.enum(["developer", "user"]),
  content: z
    .array(z.strictObject({ type: z.literal("input_text"), text: z.string() }))
    .min(1),
});
const Request = z.object({
  input: z.array(z.unknown()),
  store: z.literal(false),
  prompt_cache_key: z.uuid(),
  client_metadata: ClientMetadata,
});
const ReadCall = z.strictObject({
  type: z.literal("function_call"),
  id: z.string().optional(),
  call_id: z.literal(readCallId),
  name: z.enum(["shell", "shell_command", "exec_command"]),
  arguments: z.string(),
});
const ReadReply = z.strictObject({
  type: z.literal("function_call_output"),
  id: z.string().optional(),
  call_id: z.literal(readCallId),
  output: z.string(),
});

export function codexSkillDelivery(input: {
  readonly requests: readonly unknown[];
  readonly skillPath: string;
  readonly project: string;
  readonly prompt: string;
  readonly scenario: Scenario;
  readonly skill: ApprovedSkill & { readonly referencePath: string };
  readonly threadId: string;
}) {
  const { requests, skillPath, project, prompt, scenario, skill, threadId } =
    input;
  const isExplicit = scenario === "explicit";
  const isInstalled = scenario !== "absent";
  const parsed = z.tuple([Request], Request).safeParse(requests);
  if (!parsed.success) {
    throw new Error("Missing the native Codex request envelope.");
  }
  const [first, followUp] = parsed.data;
  const initialTurn = readTurnIdentity(first, threadId, "read-only");
  if (
    !initialTurn ||
    (followUp &&
      !isDeepStrictEqual(
        initialTurn,
        readTurnIdentity(followUp, threadId, "read-only"),
      ))
  ) {
    throw new Error(
      "Codex requests do not belong to the launched native turn.",
    );
  }
  const messages = z.array(Message).safeParse(first.input);
  if (
    !messages.success ||
    new Set(messages.data.map(({ id }) => id)).size !== first.input.length
  ) {
    throw new Error("Unexpected item in the initial Codex message transcript.");
  }
  const developer = messages.data
    .filter(({ role }) => role === "developer")
    .map(({ content }) => content.map(({ text }) => text));
  const [[catalog] = [], [inventory, permissions] = []] = developer;
  if (
    !inventory?.startsWith("<skills_instructions>\n") ||
    !inventory.endsWith("\n</skills_instructions>")
  ) {
    throw new Error("Missing the native Codex skill inventory.");
  }
  const offered = inventory
    .split("\n")
    .filter((line) => /^\s*-\s+review-change(?:\s*:|\s*$)/u.test(line));
  const inventoryEvidence = {
    sha256: hash("sha256", inventory),
    reviewChangeEntries: offered.length,
    entries: offered,
  };

  const user = messages.data
    .filter(({ role }) => role === "user")
    .map(({ content }) => content.map(({ text }) => text));
  const [[environment] = [], deliveredPrompt = [], [frame] = []] = user;
  const promptEvidence = {
    sha256: hash("sha256", prompt),
    role: "user",
  } as const;
  const contexts = [...developer, ...(isExplicit ? user.slice(0, -1) : user)];
  const includesSkillBody = contexts
    .map((blocks) => blocks.join(""))
    .some(
      (text) =>
        text.includes(skillPath) ||
        text.includes("<name>review-change</name>") ||
        text.includes(skill.body),
    );
  if (!isInstalled && (offered.length > 0 || includesSkillBody)) {
    throw new Error("Codex offered the removed project skill.");
  }
  if (includesSkillBody) {
    throw new Error("Codex delivered a skill body before the scripted choice.");
  }

  if (
    user.length !== (isExplicit ? 3 : 2) ||
    user[0]?.length !== 1 ||
    deliveredPrompt.length !== 1 ||
    deliveredPrompt[0] !== prompt
  ) {
    throw new Error(
      "Codex did not deliver the expected submitted user message.",
    );
  }
  if (
    !environment ||
    !matchesEnvironment({ context: environment, sandbox: "read-only", project })
  ) {
    throw new Error("Unexpected contents in the native Codex environment.");
  }
  if (
    developer.length !== 2 ||
    messages.data[0]?.role !== "developer" ||
    messages.data[1]?.role !== "developer" ||
    developer[0]?.length !== 1 ||
    developer[1]?.length !== 2 ||
    catalog !== catalogInstructions ||
    !permissions ||
    !matchesReadOnlyPermissions(permissions) ||
    /<\/?permissions instructions>/u.test(inventory)
  ) {
    throw new Error(
      "Codex permission evidence does not match the read-only launch.",
    );
  }
  if (
    isInstalled &&
    (offered.length !== 1 ||
      offered[0] !==
        `- review-change: ${skill.description} (file: r1/review-change/SKILL.md)`)
  ) {
    throw new Error(
      "Codex did not advertise the approved review-change description.",
    );
  }
  if (scenario === "summary" || scenario === "absent") {
    if (requests.length !== 1) {
      throw new Error(
        "Unexpected Codex follow-up after the scripted terminal reply.",
      );
    }

    return {
      skill: isInstalled ? "advertised" : "absent",
      inventory: inventoryEvidence,
      prompt: promptEvidence,
      initialSkillBody: null,
      scriptedChoice: "terminal-reply",
      calls: [],
    } as const;
  }
  const header = `<skill>\n<name>review-change</name>\n<path>${skillPath}</path>\n`;
  const footer = "</skill>";
  const body = frame?.slice(header.length, -footer.length).trim();
  if (
    isExplicit &&
    (user[2]?.length !== 1 ||
      !frame?.startsWith(header) ||
      !frame.endsWith(footer) ||
      body !== skill.markdown.trim())
  ) {
    throw new Error("Codex did not deliver the expected project skill.");
  }
  if (
    requests.length !== 2 ||
    !followUp ||
    followUp.input.length !== first.input.length + 2 ||
    !isDeepStrictEqual(followUp.input.slice(0, first.input.length), first.input)
  ) {
    throw new Error("Missing the linked Codex read result.");
  }

  const evidence = {
    inventory: inventoryEvidence,
    prompt: promptEvidence,
  };
  const entries = followUp.input.slice(first.input.length);
  if (!isExplicit) {
    return {
      ...evidence,
      initialSkillBody: null,
      scriptedChoice: "read-skill",
      skillRead: verifyRead({
        entries,
        path: skillPath,
        expected: skill.markdown,
      }),
    } as const;
  }

  return {
    ...evidence,
    skill: "delivered",
    initialSkillBody: {
      path: skillPath,
      sha256: hash("sha256", skill.markdown.trim()),
    },
    scriptedChoice: "read-reference",
    reference: verifyRead({
      entries,
      path: skill.referencePath,
      expected: skill.reference,
    }),
  } as const;
}

// The exact output from the pinned Bubblewrap binary in the nested namespace.
const namespaceRefusal =
  "bwrap: No permissions to create a new namespace, likely because the kernel does not allow non-privileged user namespaces. See <https://deb.li/bubblewrap> or <file:///usr/share/doc/bubblewrap/README.Debian.gz>.\n";

function verifyRead(input: {
  readonly entries: readonly unknown[];
  readonly expected: string;
  readonly path: string;
}) {
  const { entries, expected, path } = input;
  const exchange = z.tuple([ReadCall, ReadReply]).safeParse(entries);
  if (!exchange.success) {
    throw new Error("Missing the linked Codex read result.");
  }
  const [call, reply] = exchange.data;
  const expectedArguments =
    call.name === "shell" ? { command: ["cat", path] } : { cmd: `cat ${path}` };
  if (call.arguments !== JSON.stringify(expectedArguments)) {
    throw new Error("Missing the linked Codex read result.");
  }

  const result =
    /^Chunk ID: [0-9a-f]+\nWall time: \d+(?:\.\d+)? seconds\nProcess exited with code (?<status>\d+)\nOriginal token count: \d+\nOutput:\n(?<output>[\s\S]*)$/u.exec(
      reply.output,
    )?.groups;
  if (result?.status === undefined || result.output === undefined) {
    throw new Error("Unexpected Codex command result framing.");
  }
  const { status, output } = result;
  const evidence = {
    path,
    callId: readCallId,
    tool: call.name,
    exitCode: Number(status),
    outputSha256: hash("sha256", output),
    expectedSha256: hash("sha256", expected),
  };
  if (status === "1" && output === namespaceRefusal) {
    return { outcome: "unverified-namespace-refusal", ...evidence } as const;
  }
  if (status !== "0" || output !== expected) {
    throw new Error(
      "Unexpected Codex read result. Expected exact fixture bytes or the pinned namespace refusal.",
    );
  }

  return { outcome: "read", ...evidence } as const;
}

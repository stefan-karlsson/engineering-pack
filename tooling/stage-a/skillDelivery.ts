import { hash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { readCallId } from "../codex/proof/endpoint.ts";

const Entry = z.looseObject({
  type: z.string(),
  id: z.string().optional(),
  role: z.string().optional(),
  call_id: z.string().optional(),
  name: z.string().optional(),
  arguments: z.string().optional(),
  output: z.string().optional(),
  content: z
    .array(z.looseObject({ type: z.string(), text: z.string().optional() }))
    .optional(),
});
const Request = z.object({ input: z.array(Entry) });
type Entry = z.infer<typeof Entry>;

export function codexSkillDelivery(input: {
  readonly requests: readonly unknown[];
  readonly skillPath: string;
  readonly prompt: string;
  readonly skill?: {
    readonly markdown: string;
    readonly reference: string;
    readonly referencePath: string;
  };
}) {
  const { requests, skillPath, prompt, skill } = input;
  const parsed = z.tuple([Request], Request).parse(requests);
  const [first, followUp] = parsed;
  if (first.input.some(({ type, id }) => type !== "message" || !id)) {
    throw new Error("Unexpected item in the initial Codex message transcript.");
  }
  const developer = first.input.flatMap((entry) =>
    messageText(entry, "developer"),
  );
  const blocks = developer.filter((text) =>
    text.startsWith("<skills_instructions>\n"),
  );
  const [inventory] = blocks;
  if (blocks.length !== 1 || !inventory?.endsWith("\n</skills_instructions>")) {
    throw new Error("Missing the native Codex skill inventory.");
  }
  const offered = inventory
    .split("\n")
    .filter((line) => /^\s*-\s+review-change\s*:/u.test(line));
  const inventoryEvidence = {
    sha256: hash("sha256", inventory),
    reviewChangeEntries: offered.length,
  };

  const user = first.input
    .filter(({ type, role }) => type === "message" && role === "user")
    .map((entry) => messageText(entry, "user"));
  const [[environment] = [], deliveredPrompt = [], [frame] = []] = user;
  const promptEvidence = {
    sha256: hash("sha256", prompt),
    role: "user",
  } as const;
  if (!skill) {
    const mentionsSkill = first.input
      .flatMap(({ content }) => content ?? [])
      .some(
        ({ text }) =>
          text?.includes(skillPath) ||
          text?.includes("<name>review-change</name>"),
      );
    if (requests.length !== 1 || offered.length > 0 || mentionsSkill) {
      throw new Error("Codex offered the removed project skill.");
    }
  }

  if (
    user.length !== (skill ? 3 : 2) ||
    user[0]?.length !== 1 ||
    !environment?.startsWith("<environment_context>\n") ||
    !environment.endsWith("\n</environment_context>") ||
    deliveredPrompt.length !== 1 ||
    deliveredPrompt[0] !== prompt
  ) {
    throw new Error(
      "Codex did not deliver the expected submitted user message.",
    );
  }
  if (!skill) {
    return {
      skill: "absent",
      inventory: inventoryEvidence,
      prompt: promptEvidence,
      reference: { outcome: "not-requested" },
    } as const;
  }

  const header = `<skill>\n<name>review-change</name>\n<path>${skillPath}</path>\n`;
  const footer = "</skill>";
  const body = frame?.slice(header.length, -footer.length).trim();
  if (
    offered.length !== 1 ||
    user[2]?.length !== 1 ||
    !frame?.startsWith(header) ||
    !frame.endsWith(footer) ||
    body !== skill.markdown.trim()
  ) {
    throw new Error("Codex did not deliver the expected project skill.");
  }
  if (
    requests.length !== 2 ||
    !followUp ||
    followUp.input.length !== first.input.length + 2 ||
    !isDeepStrictEqual(followUp.input.slice(0, first.input.length), first.input)
  ) {
    throw new Error("Missing the linked Codex reference read result.");
  }

  return {
    skill: "delivered",
    inventory: inventoryEvidence,
    prompt: promptEvidence,
    skillSource: { path: skillPath, sha256: hash("sha256", body) },
    reference: verifyReference({
      entries: followUp.input.slice(first.input.length),
      ...skill,
    }),
  } as const;
}

function messageText(entry: Entry, role: string) {
  return entry.type === "message" && entry.role === role
    ? (entry.content ?? []).flatMap(({ type, text }) =>
        type === "input_text" && text !== undefined ? [text] : [],
      )
    : [];
}

function verifyReference(input: {
  readonly entries: readonly Entry[];
  readonly reference: string;
  readonly referencePath: string;
}) {
  const { entries, reference, referencePath } = input;
  const [call, reply] = entries;
  const knownShell =
    call?.name === "shell" ||
    call?.name === "shell_command" ||
    call?.name === "exec_command";
  const expectedArguments =
    call?.name === "shell"
      ? { command: ["cat", referencePath] }
      : { cmd: `cat ${referencePath}` };
  if (
    call?.type !== "function_call" ||
    call.call_id !== readCallId ||
    !knownShell ||
    call.arguments !== JSON.stringify(expectedArguments) ||
    reply?.type !== "function_call_output" ||
    reply.call_id !== call.call_id ||
    reply.output === undefined
  ) {
    throw new Error("Missing the linked Codex reference read result.");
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
    path: referencePath,
    callId: readCallId,
    exitCode: Number(status),
    outputSha256: hash("sha256", output),
    expectedSha256: hash("sha256", reference),
  };
  if (
    status === "1" &&
    /^bwrap: No permissions to create a new namespace(?:[,.][^\n]*)?\n?$/u.test(
      output,
    )
  ) {
    return {
      outcome: "unverified-namespace-refusal",
      ...evidence,
      diagnostic: output,
    } as const;
  }
  if (status !== "0" || output !== reference) {
    throw new Error(
      "Codex did not return the exact reference bytes from a successful command.",
    );
  }

  return { outcome: "read", ...evidence } as const;
}

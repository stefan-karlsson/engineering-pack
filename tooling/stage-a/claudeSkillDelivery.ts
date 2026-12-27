import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import type { Request } from "../claude/proof/endpoint.ts";
import {
  ClaudeToolResult,
  claudeText,
  followingClaudeExchange,
  verifyClaudeReference,
} from "./claudeReference.ts";
import type { ApprovedSkill, Scenario } from "./observe.ts";

export const invokeSkillCall = {
  id: "fixture_skill",
  name: "Skill",
  input: { skill: "review-change" },
};

export function claudeSkillDelivery(input: {
  readonly scenario: Scenario;
  readonly requests: readonly Request[];
  readonly prompt: string;
  readonly skillFolder: string;
  readonly skill: ApprovedSkill;
  readonly sessionId: string;
  readonly referencePath: string;
  readonly referenceCallId: string;
}) {
  const {
    scenario,
    requests,
    prompt,
    skillFolder,
    skill,
    sessionId,
    referencePath,
    referenceCallId,
  } = input;
  const [initial, followUp] = requests;
  assert.ok(initial);
  assert.equal(
    requests.length,
    scenario === "explicit" || scenario === "natural-review" ? 2 : 1,
  );

  verifySession({ requests, sessionId });
  const isInstalled = scenario !== "absent";
  const [submittedMessage, context] = initial.messages;
  assert.ok(
    initial.messages.length === 2 &&
      submittedMessage?.role === "user" &&
      context?.role === "system",
    "Unexpected Claude message order before the scripted choice.",
  );
  const system = [
    initial.system ? claudeText(initial.system).join("") : "",
    claudeText(context.content).join(""),
  ];
  const advertised = findAdvertisement(system);
  assert.ok(
    isInstalled
      ? advertised.length === 1 &&
          (advertised[0] === "- review-change" ||
            advertised[0] === `- review-change: ${skill.description}`)
      : advertised.length === 0,
    "Unexpected review-change entry in the initial Claude skill inventory.",
  );
  const inventory = {
    entries: advertised,
    skillToolOffered: initial.tools?.some(({ name }) => name === "Skill"),
  };
  const command = `<command-message>review-change</command-message>\n<command-name>/review-change</command-name>\n<command-args>${prompt}</command-args>\n`;
  const submitted = scenario === "explicit" ? command : prompt;
  const user = claudeText(submittedMessage.content);
  const [gitReminder, attribution, actual, ...expansion] = user;
  const isExplicit = scenario === "explicit";
  assert.ok(
    matchesReminders({ gitReminder, attribution, isInstalled }) &&
      actual === submitted &&
      expansion.length === (isExplicit ? 1 : 0),
    "Unexpected user blocks in the initial Claude request.",
  );
  const request = { role: "user", sha256: hash("sha256", submitted) };
  const header = `Base directory for this skill: ${skillFolder}\n\n`;
  const userBeforeExpansion = isExplicit ? user.slice(0, -1) : user;
  const contexts = [...system, userBeforeExpansion.join("")];
  assert.ok(
    !contexts.some(
      (text) => text.includes(header) || text.includes(skill.body),
    ),
    "Claude sent an unexpected skill body.",
  );

  if (isExplicit) {
    const [frame] = expansion;
    const footer = `\nARGUMENTS: ${prompt}`;
    assert.ok(frame);
    assert.ok(frame.startsWith(header) && frame.endsWith(footer));
    assert.equal(frame.slice(header.length, -footer.length).trim(), skill.body);

    return {
      inventory,
      request,
      initialSkillBody: bodyEvidence({ skillFolder, body: skill.body }),
      scriptedChoice: "read-reference",
      reference: verifyClaudeReference({
        initial,
        followUp,
        callId: referenceCallId,
        referencePath,
        expected: skill.reference,
      }),
    } as const;
  }

  const initialEvidence = { inventory, request, initialSkillBody: null };
  if (scenario !== "natural-review") {
    return {
      ...initialEvidence,
      scriptedChoice: "terminal-reply",
      calls: [],
    } as const;
  }

  assert.ok(inventory.skillToolOffered);
  const [assistant, reply] = followingClaudeExchange({ initial, followUp });
  assert.ok(assistant?.role === "assistant" && reply?.role === "user");
  assert.deepEqual(assistant.content, [
    { type: "tool_use", ...invokeSkillCall },
  ]);
  assert.ok(Array.isArray(reply.content));
  const [linked, body] = reply.content;
  const result = ClaudeToolResult.safeParse(linked).data;
  assert.ok(
    reply.content.length === 2 && result,
    "Invalid Claude Skill result.",
  );
  assert.equal(result.tool_use_id, invokeSkillCall.id);
  assert.equal(result.content, "Launching skill: review-change");
  assert.ok(!result.is_error);
  assert.ok(body);
  const [deliveredBody] = claudeText([body]);
  assert.equal(deliveredBody?.trimEnd(), `${header}${skill.body}`);

  return {
    ...initialEvidence,
    scriptedChoice: "request-skill",
    call: invokeSkillCall,
    result: { callId: result.tool_use_id, text: result.content },
    followUpSkillBody: bodyEvidence({ skillFolder, body: skill.body }),
  } as const;
}

const Identity = z.strictObject({
  session_id: z.uuid(),
  device_id: z.string().min(1),
  account_uuid: z.literal(""),
  cc_entrypoint: z.literal("sdk-cli"),
});

function verifySession(input: {
  requests: readonly Request[];
  sessionId: string;
}) {
  const identities = input.requests.map(({ metadata }) => {
    const envelope = z
      .strictObject({ user_id: z.string() })
      .safeParse(metadata);
    if (!envelope.success) {
      return undefined;
    }

    try {
      return Identity.safeParse(JSON.parse(envelope.data.user_id)).data;
    } catch {
      return undefined;
    }
  });
  const [first] = identities;
  if (
    !first ||
    identities.some(
      (identity) =>
        identity?.session_id !== input.sessionId ||
        identity.device_id !== first.device_id,
    )
  ) {
    throw new Error(
      "Claude requests do not belong to the launched native session.",
    );
  }
}

// These are the pinned client's two Git reminders and attribution reminder
// in the disposable, commit-free journey. The installed files change after removal.
const reminderDigests = {
  installed: "df2888a39423406dd76a67f8c474ea549651b8b47b37bb5434bbab21b2cf2c0e",
  removed: "6ba0bedc04bb2a1e4088e0dc21eca56f1b09e30b0dd28b27a51495e5accc94bd",
  attribution:
    "6fcc1f9b43af14861a7e5f2da36455f8077800d7e2227cb906a76d0a1865866d",
};

function matchesReminders(input: {
  readonly gitReminder: string | undefined;
  readonly attribution: string | undefined;
  readonly isInstalled: boolean;
}) {
  const { gitReminder, attribution, isInstalled } = input;
  return (
    gitReminder !== undefined &&
    attribution !== undefined &&
    hash("sha256", gitReminder) ===
      reminderDigests[isInstalled ? "installed" : "removed"] &&
    hash("sha256", attribution) === reminderDigests.attribution
  );
}

function findAdvertisement(system: readonly string[]) {
  const heading =
    "The following skills are available for use with the Skill tool:";
  return system.flatMap((text) => {
    const start = text.indexOf(heading);
    return start < 0
      ? []
      : text
          .slice(start + heading.length)
          .split("\n")
          .filter((line) => /^- review-change(?:[:\s]|$)/u.test(line));
  });
}

function bodyEvidence(input: { skillFolder: string; body: string }) {
  const { skillFolder, body } = input;
  return { path: join(skillFolder, "SKILL.md"), sha256: hash("sha256", body) };
}

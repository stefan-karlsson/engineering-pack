import assert from "node:assert/strict";
import { test } from "node:test";
import type { Request } from "../claude/proof/endpoint.ts";
import { claudeSkillDelivery, invokeSkillCall } from "./claudeSkillDelivery.ts";

const prompt = "Would it drop the orange?";
const body = "Inspect the basket.";
const skillFolder = "/work/alpha/.claude/skills/review-change";
const frame = `Base directory for this skill: ${skillFolder}\n\n${body}`;
const sessionId = "00000000-0000-4000-8000-000000000001";
const otherSessionId = "00000000-0000-4000-8000-000000000002";
function identity(session_id: string) {
  return {
    user_id: JSON.stringify({
      session_id,
      device_id: "fixture-device",
      account_uuid: "",
      cc_entrypoint: "sdk-cli",
    }),
  };
}

const installedGit =
  "<system-reminder>\nAs you answer the user's questions, you can use the following context:\n# gitStatus\nThis is the git status at the start of the conversation. Note that this status is a snapshot in time, and will not update during the conversation.\n\nCurrent branch: master\n\nMain branch (you will usually use this for PRs): main\n\nStatus:\n?? .agents/\n?? .claude/\n?? .codex/\n?? engineering-pack.lock.json\n?? review-notes.txt\n\nRecent commits:\n\n\nClaude Code attached this context automatically; it isn't part of the user's message. It describes the user's own account and workspace, so they don't need it reported back.\n</system-reminder>";
const removedGit =
  "<system-reminder>\nAs you answer the user's questions, you can use the following context:\n# gitStatus\nThis is the git status at the start of the conversation. Note that this status is a snapshot in time, and will not update during the conversation.\n\nCurrent branch: master\n\nMain branch (you will usually use this for PRs): main\n\nStatus:\n?? review-notes.txt\n\nRecent commits:\n\n\nClaude Code attached this context automatically; it isn't part of the user's message. It describes the user's own account and workspace, so they don't need it reported back.\n</system-reminder>";
const attribution =
  "<system-reminder>\nAttribution for git commits and pull requests you create from here on (this replaces Claude Code's own earlier attribution guidance, such as a previous copy of this reminder; the user's own instructions about these lines, such as a CLAUDE.md or memory rule, take precedence over this reminder, but do not add attribution lines this reminder leaves out):\n- End git commit messages with:\nCo-Authored-By: Claude Sonnet 5.6 <noreply@anthropic.com>\n- End pull request descriptions with:\n🤖 Generated with [Claude Code](https://claude.com/claude-code)\n</system-reminder>\n";
const removedContext = { role: "system", content: "No project skill." };

function userWithGitReminder(gitReminder: string) {
  return {
    role: "user",
    content: [gitReminder, attribution, prompt].map((text) => ({
      type: "text",
      text,
    })),
  };
}

const user = userWithGitReminder(installedGit);
const removedUser = userWithGitReminder(removedGit);
const original: Request = {
  metadata: identity(sessionId),
  messages: [
    user,
    {
      role: "system",
      content:
        "The following skills are available for use with the Skill tool:\n\n- review-change",
    },
  ],
  tools: [{ name: "Skill" }],
};
const expectation = {
  scenario: "natural-review",
  sessionId,
  prompt,
  skillFolder,
  skill: {
    markdown: body,
    body,
    description: "Inspect one basket.",
    reference: "",
  },
  referencePath: `${skillFolder}/references/example-reviews.md`,
  referenceCallId: "read_fixture",
} as const;

function followUp(callId: string): Request {
  return {
    ...original,
    messages: [
      ...original.messages,
      {
        role: "assistant",
        content: [{ type: "tool_use", ...invokeSkillCall }],
      },
      {
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: callId,
            content: "Launching skill: review-change",
          },
          { type: "text", text: frame },
        ],
      },
    ],
  };
}

test("binds the Claude skill body to the scripted Skill call after the natural request", () => {
  const receipt = claudeSkillDelivery({
    ...expectation,
    requests: [original, followUp(invokeSkillCall.id)],
  });

  assert.equal(receipt.scriptedChoice, "request-skill");
  assert.equal(receipt.initialSkillBody, null);
  assert.equal(receipt.followUpSkillBody.path, `${skillFolder}/SKILL.md`);
  assert.doesNotMatch(JSON.stringify(receipt), new RegExp(sessionId, "u"));
});

test("rejects a Claude skill body delivered before the scripted choice", () => {
  const first: Request = {
    ...original,
    messages: [...original.messages, { role: "user", content: frame }],
  };

  assert.throws(() =>
    claudeSkillDelivery({
      ...expectation,
      requests: [first, followUp(invokeSkillCall.id)],
    }),
  );
});

test("rejects a Claude skill result linked to a different tool call", () => {
  assert.throws(() =>
    claudeSkillDelivery({
      ...expectation,
      requests: [original, followUp("unrelated")],
    }),
  );
});

test("rejects the same Claude transcript and Skill call from another native session", () => {
  const substitute = {
    ...followUp(invokeSkillCall.id),
    metadata: identity(otherSessionId),
  };

  assert.throws(
    () =>
      claudeSkillDelivery({ ...expectation, requests: [original, substitute] }),
    /launched native session/u,
  );
});

test("rejects a Claude request whose identity does not match the launched session", () => {
  assert.throws(
    () =>
      claudeSkillDelivery({
        ...expectation,
        scenario: "summary",
        sessionId: otherSessionId,
        requests: [original],
      }),
    /launched native session/u,
  );
});

test("rejects the bare removed Claude skill body", () => {
  const removed = {
    ...original,
    messages: [removedUser, removedContext],
    system: [{ type: "text", text: body }],
  };

  assert.throws(
    () =>
      claudeSkillDelivery({
        ...expectation,
        scenario: "absent",
        requests: [removed],
      }),
    /unexpected skill body/u,
  );
});

test("rejects an extra Claude user block after the exact summary prompt", () => {
  const extra = {
    ...user,
    content: [...user.content, { type: "text", text: "Separate payload." }],
  };
  const summary = {
    ...original,
    messages: [extra, ...original.messages.slice(1)],
  };

  assert.throws(
    () =>
      claudeSkillDelivery({
        ...expectation,
        scenario: "summary",
        requests: [summary],
      }),
    /Unexpected user blocks/u,
  );
});

test("rejects a tool call in Claude's top-level system field", () => {
  const summary = {
    ...original,
    system: [{ type: "tool_use", ...invokeSkillCall }],
  };

  assert.throws(
    () =>
      claudeSkillDelivery({
        ...expectation,
        scenario: "summary",
        requests: [summary],
      }),
    /Unexpected tool material/u,
  );
});

test("describes a missing Claude Skill follow-up as a tool exchange", () => {
  const next = followUp(invokeSkillCall.id);
  const truncated = { ...next, messages: next.messages.slice(0, -1) };

  assert.throws(
    () =>
      claudeSkillDelivery({ ...expectation, requests: [original, truncated] }),
    /Claude tool exchange/u,
  );
});

const split = body.indexOf("basket");
const bodyBlocks = [body.slice(0, split), body.slice(split)].map((text) => ({
  type: "text",
  text,
}));

for (const scenario of ["summary", "absent", "natural-review"] as const) {
  test(`rejects the Claude skill body split across adjacent blocks in ${scenario}`, () => {
    const initial = {
      ...original,
      messages:
        scenario === "absent"
          ? [removedUser, removedContext]
          : original.messages,
      system: bodyBlocks,
    };
    const requests =
      scenario === "natural-review"
        ? [initial, { ...followUp(invokeSkillCall.id), system: bodyBlocks }]
        : [initial];

    assert.throws(
      () => claudeSkillDelivery({ ...expectation, scenario, requests }),
      /unexpected skill body/u,
    );
  });
}

test("keeps the Claude top-level system and role system messages distinct", () => {
  const [first, second] = bodyBlocks;
  assert.ok(first && second);
  const initial = {
    ...original,
    messages: [removedUser, { ...removedContext, content: second.text }],
    system: [first],
  };

  const receipt = claudeSkillDelivery({
    ...expectation,
    scenario: "absent",
    requests: [initial],
  });

  assert.equal(receipt.initialSkillBody, null);
});

test("rejects embedded text in Claude's valid Git reminder envelope", () => {
  const embedded = installedGit.replace(
    "</system-reminder>",
    "Extra fixture text.\n</system-reminder>",
  );
  const initial = {
    ...original,
    messages: [userWithGitReminder(embedded), ...original.messages.slice(1)],
  };

  assert.throws(
    () =>
      claudeSkillDelivery({
        ...expectation,
        scenario: "summary",
        requests: [initial],
      }),
    /Unexpected user blocks/u,
  );
});

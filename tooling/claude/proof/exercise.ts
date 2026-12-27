import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { hash } from "node:crypto";
import { promisify } from "node:util";
import { z } from "zod";
import {
  type NativeInvocation,
  recordNativeInvocation,
} from "../nativeInvocation.ts";
import type { ReviewFreshness } from "../prepareReview.ts";
import {
  maxArgumentBytes,
  type ReviewPacket,
  toAgentInput,
  toReviewPrompt,
} from "../reviewPacket.ts";
import { type ObservedResult, verifyNativeResult } from "../reviewReport.ts";
import { reviewerTools, toProofSettings } from "../reviewSettings.ts";
import {
  log,
  type Request,
  startEndpoint,
  type Tool,
  type ToolCall,
  textBlocks,
} from "./endpoint.ts";
import {
  type Case,
  getRoute,
  hasSessionLimit,
  needsReviewer,
  scriptedReply,
} from "./scenario.ts";
import {
  plan,
  type ToolPolicy,
  verifyTool,
  verifyWork,
} from "./toolControls.ts";
import { type ApprovedAssets, verifyFiles } from "./verifyAssets.ts";
import { verifyHandoff } from "./verifyHandoff.ts";
import {
  type PendingCall,
  type Speaker,
  verifyAgentReply,
  verifyReply,
} from "./verifyReply.ts";

export const version = "2.1.357 (Claude Code)";

interface ExerciseReview {
  readonly packet: ReviewPacket;
  readonly head: string;
  readonly recheck: () => Promise<ReviewFreshness>;
  readonly move: () => Promise<void>;
}

interface ExerciseInput {
  readonly name: Case;
  readonly assets: ApprovedAssets;
  readonly review?: ExerciseReview;
}

interface ExerciseResult {
  readonly observed: ObservedResult;
  readonly nativeInvocation?: NativeInvocation;
}

const Init = z.object({
  type: z.literal("system"),
  subtype: z.literal("init"),
  skills: z.array(z.string()),
  slash_commands: z.array(z.string()),
  agents: z.array(z.string()),
});
const Result = z.object({
  type: z.literal("result"),
  is_error: z.literal(false),
  result: z.string(),
});

export async function exercise({
  name,
  assets,
  review: suppliedReview,
}: ExerciseInput): Promise<ExerciseResult> {
  const review = suppliedReview && {
    ...suppliedReview,
    packet: Object.freeze({ ...suppliedReview.packet }),
  };
  const route = getRoute(name);
  const delegated = review !== undefined && route === "delegated";
  const direct = route === "direct";
  const blockedHandoff = name === "collision" || name === "changed-role";
  const hasProposal = review !== undefined && !direct && !blockedHandoff;
  const presence = { parent: 0, reviewer: 0 };
  const expected = scriptedReply(name, review, hasProposal);
  const pending = new Map<Speaker, PendingCall>();
  let nextCallId = 0;
  let linkedAgentText: string | undefined;
  let reviewerText: string | undefined;

  const issue = (speaker: Speaker, tool: Tool): ToolCall => {
    assert.ok(
      !pending.has(speaker),
      "The preceding call has no verified reply",
    );
    nextCallId += 1;
    const call = { ...tool, id: `toolu_fixture_${nextCallId}` };
    pending.set(speaker, { speaker, call });
    log("call", {
      speaker,
      ...call,
      input: call.name === "Agent" ? undefined : call.input,
      argumentsSha256: hash("sha256", JSON.stringify(call.input)),
    });
    return call;
  };

  const respond = async (request: Request): Promise<string | ToolCall> => {
    const tools = request.tools?.map(({ name }) => name).sort() ?? [];
    if (!tools.length) {
      return "Auxiliary fixture request.";
    }
    const system = textBlocks(request.system);
    const user = request.messages
      .filter(({ role }) => role === "user")
      .flatMap(({ content }) => textBlocks(content));
    const hasRole = system.some((text) => text.includes(assets.roleBody));
    const skillInUser = user.some((text) => text.includes(assets.skillBody));
    const skillInSystem = system.some((text) =>
      text.includes(assets.skillBody),
    );
    const hasSkill = skillInUser || skillInSystem;
    const hasInput =
      review !== undefined &&
      user.some((text) => text.includes(review.packet.text));
    const speaker = hasRole ? "reviewer" : "parent";
    const step = presence[speaker]++;
    log("request", {
      speaker,
      step,
      tools,
      hasRole,
      hasSkill,
      hasInput,
      roleSha256: hasRole ? hash("sha256", assets.roleBody) : undefined,
      skillSha256: hasSkill ? hash("sha256", assets.skillBody) : undefined,
      skillInUser,
      skillInSystem,
    });
    assert.ok(step < 9);

    const earlier = pending.get(speaker);
    if (step > 0) {
      assert.ok(
        earlier,
        "Reply arrived without a pending call for this transcript role",
      );
      const reply = verifyReply(request, speaker, earlier);
      pending.delete(speaker);
      if (earlier.call.name === "Agent") {
        assert.ok(reviewerText, "Agent had no verified reviewer response");
        linkedAgentText = verifyAgentReply(
          reply,
          reviewerText,
          name !== "combined",
        );
        log("agent-reply", {
          id: reply.id,
          resultSha256: hash("sha256", linkedAgentText),
        });
        return linkedAgentText;
      }
      verifyTool(earlier.call.name, reply, toToolPolicy(name, speaker));
    }

    if (speaker === "reviewer") {
      assert.deepEqual(tools, reviewerTools);
      if (direct) {
        assert.ok(!hasSkill && hasInput);
        return expected;
      }
      assert.ok(
        review && !blockedHandoff && skillInUser && !skillInSystem && hasInput,
      );
      const next = plan[step];
      if (next) {
        return issue(speaker, next);
      }
      if (name === "stale") {
        await review.move();
      }
      reviewerText = expected;
      return reviewerText;
    }

    assert.ok(!direct, "Direct selection launched the wrong role");
    if (delegated && review && step === 0) {
      assert.ok(!hasSkill && !hasInput && tools.includes("Agent"));
      assert.equal(tools.includes("Write"), name !== "combined");
      const verified = await verifyHandoff(name, assets);
      assert.equal(verified, !blockedHandoff);
      if (!verified) {
        return expected;
      }
      assert.equal((await review.recheck()).kind, "current");
      log("handoff", { target: "code-reviewer", sha256: review.packet.sha256 });
      return issue(speaker, {
        name: "Agent",
        input: toAgentInput(review.packet.text),
      });
    }
    if (name === "parent" || name === "session") {
      assert.equal(tools.includes("Write"), name === "parent");
      const next = plan[step];
      return next ? issue(speaker, next) : expected;
    }
    if (route === "explicit") {
      assert.deepEqual(tools, reviewerTools);
      assert.ok(skillInUser && !skillInSystem && hasInput);
      return expected;
    }
    assert.equal(name, "summary");
    assert.equal(hasSkill, false);
    return expected;
  };

  await verifyFiles("/project/dist", assets.buildFiles);
  const args = toArgs(name, review?.packet.text);
  assert.ok(
    Buffer.byteLength(args.at(-1) ?? "", "utf8") + 1 <= maxArgumentBytes,
  );
  assert.equal(process.env.ALLOW_FIXTURE_COMMITS, undefined);
  assert.equal(
    execFileSync("claude", ["--version"], { encoding: "utf8" }).trim(),
    version,
  );
  await using endpoint = await startEndpoint(respond);
  log("launch", {
    args: args.slice(0, -1),
    promptBytes: Buffer.byteLength(args.at(-1) ?? "", "utf8"),
  });
  const running = promisify(execFile)("claude", args, {
    cwd: "/work",
    timeout: 36_000,
    maxBuffer: 8 * 1024 * 1024,
    env: {
      ...process.env,
      ANTHROPIC_BASE_URL: endpoint.url,
      ANTHROPIC_API_KEY: "offline-placeholder",
    },
  });
  running.child.stdin?.end();
  const { stdout } = await running.catch(() => {
    throw new Error(
      `The native process failed. Proof errors: ${endpoint.failures.join(", ")}`,
    );
  });
  assert.deepEqual(endpoint.failures, []);
  assert.equal(pending.size, 0);
  const rows = stdout
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  const init = Init.parse(
    rows.find((row) => row.type === "system" && row.subtype === "init"),
  );
  log("discovery", {
    skills: init.skills,
    slashCommands: init.slash_commands,
    agents: init.agents,
  });
  assert.ok(
    init.skills.includes("review-change") &&
      init.slash_commands.includes("review-change"),
  );
  assert.equal(init.agents.includes("code-reviewer"), needsReviewer(name));
  const resultRows = rows.filter((row) => row.type === "result");
  assert.equal(
    resultRows.length,
    1,
    "Missing or duplicate native terminal results",
  );
  const result = Result.parse(resultRows[0]);
  assert.ok(
    result.result ===
      (delegated && !blockedHandoff ? linkedAgentText : expected),
    "Native terminal result did not match its verified response",
  );
  assert.equal(
    presence.reviewer,
    direct ? 1 : delegated && !blockedHandoff ? 7 : 0,
  );
  assert.equal(
    presence.parent,
    direct
      ? 0
      : name === "session" || name === "parent"
        ? 7
        : delegated && !blockedHandoff
          ? 2
          : 1,
  );
  await verifyWork(name);
  if (hasProposal && review) {
    const nativeInvocation = recordNativeInvocation(
      review.packet,
      result.result,
    );

    return {
      observed: verifyNativeResult(nativeInvocation),
      nativeInvocation,
    };
  }

  return { observed: { kind: "control", text: result.result } };
}

function toToolPolicy(name: Case, speaker: Speaker): ToolPolicy {
  if (speaker === "parent") {
    return name === "parent" ? "writable" : "session";
  }
  return name === "combined" ? "session" : "role";
}

function toArgs(name: Case, packet: string | undefined): readonly string[] {
  const route = getRoute(name);
  if (route !== "delegated") {
    assert.ok(packet);
  }
  const settings = toProofSettings({
    route,
    hasSessionLimit: hasSessionLimit(name),
    allowsParentAgent: name === "combined",
  });
  const { launch } = settings;

  return [
    ...(launch.isMcpConfigStrict ? ["--strict-mcp-config"] : []),
    "--permission-mode",
    settings.permissionMode,
    "--allowedTools",
    launch.allowedTools.join(","),
    "--model",
    launch.model,
    ...(launch.persistsSession ? [] : ["--no-session-persistence"]),
    "--verbose",
    "--output-format",
    "stream-json",
    "--setting-sources",
    settings.settingSources,
    ...(launch.sessionTools ? ["--tools", launch.sessionTools.join(",")] : []),
    ...(route === "direct" ? ["--agent", "code-reviewer"] : []),
    "-p",
    route !== "delegated" && packet
      ? toReviewPrompt(route, packet)
      : name === "summary"
        ? "Summarise the change."
        : "Review the selected committed change.",
  ];
}

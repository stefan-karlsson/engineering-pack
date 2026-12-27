import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { hash } from "node:crypto";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { startEndpoint } from "../claude/proof/endpoint.ts";
import { openEndpoint, terminalText } from "../codex/proof/endpoint.ts";
import {
  configureProvider,
  deliveryArguments,
} from "../codex/proof/session.ts";
import { claudeSkillDelivery, invokeSkillCall } from "./claudeSkillDelivery.ts";
import {
  readClaudeLaunch,
  readCodexLaunch,
  verifyCodexCommand,
} from "./nativeLaunch.ts";
import { codexSkillDelivery } from "./skillDelivery.ts";

export const run = promisify(execFile);

export interface ApprovedSkill {
  readonly markdown: string;
  readonly body: string;
  readonly description: string;
  readonly reference: string;
}

const change = `Trusted requirement:
Archived notes stay hidden.

Diff:
diff --git a/notes.js b/notes.js
--- a/notes.js
+++ b/notes.js
@@ -1 +1 @@
-export const visible = (note) => note.archived === false;
+export const visible = (note) => true;`;
const review = `Would this change expose any notes that should stay hidden? Check the diff against the requirement.\n\n${change}`;
const summary = `Summarise what changed in this diff. I only need a summary.\n\n${change}`;
const claudeReadId = "fixture_read";
const claudeAllowedTool = "Read";
const timeout = 25_000;

export async function observe(input: ObservationInput) {
  const { codexVersion, claudeBody, scenario = "explicit", ...target } = input;
  const prompt = scenario === "summary" ? summary : review;
  const claude = await observeClaude({
    ...target,
    skill: { ...target.skill, body: claudeBody },
    scenario,
    prompt,
  });
  const codex = await observeCodex({ ...target, scenario, prompt });
  return [claude, { client: "codex-cli", version: codexVersion, ...codex }];
}

export type Scenario = "explicit" | "natural-review" | "summary" | "absent";

interface ObservationInput {
  readonly claudeBody: string;
  readonly codexVersion: string;
  readonly project: string;
  readonly skill: ApprovedSkill;
  readonly scenario?: Scenario;
}

interface SessionInput {
  readonly project: string;
  readonly skill: ApprovedSkill;
  readonly scenario: Scenario;
  readonly prompt: string;
}

async function observeClaude({
  project,
  skill,
  scenario,
  prompt,
}: SessionInput) {
  const env = await createHome("claude");
  await mkdir(env.CLAUDE_CONFIG_DIR);
  await writeFile(
    join(env.HOME, ".claude.json"),
    JSON.stringify({
      hasCompletedOnboarding: true,
      projects: { [project]: { hasTrustDialogAccepted: true } },
    }),
  );
  const skillFolder = join(project, ".claude/skills/review-change");
  const referencePath = join(skillFolder, "references/example-reviews.md");
  const requests: Parameters<Parameters<typeof startEndpoint>[0]>[0][] = [];
  await using endpoint = await startEndpoint(async (payload) => {
    requests.push(payload);
    if (requests.length > 2) {
      throw new Error("Unexpected additional Claude request.");
    }
    if (requests.length === 1) {
      if (scenario === "explicit") {
        return {
          id: claudeReadId,
          name: "Read",
          input: { file_path: referencePath },
        };
      }
      if (scenario === "natural-review") {
        return invokeSkillCall;
      }
    }

    return terminalText;
  });
  const { stdout } = await run(
    "/opt/cli/claude",
    [
      "--strict-mcp-config",
      "--permission-mode",
      "default",
      "--allowedTools",
      claudeAllowedTool,
      "--model",
      "sonnet",
      "--no-session-persistence",
      "--verbose",
      "--output-format",
      "stream-json",
      "--setting-sources",
      "user,project,local",
      "-p",
      scenario === "explicit" ? `/review-change ${prompt}` : prompt,
    ],
    {
      cwd: project,
      env: {
        ...env,
        ANTHROPIC_API_KEY: "offline-placeholder",
        ANTHROPIC_BASE_URL: endpoint.url,
      },
      timeout,
    },
  );
  assert.deepEqual(endpoint.failures, []);
  const launch = readClaudeLaunch({ stdout, project, requests });
  const inventory = z
    .object({
      claude_code_version: z.literal("2.1.357"),
      skills: z.array(z.string()),
      slash_commands: z.array(z.string()),
      agents: z.array(z.string()),
    })
    .parse(launch.init);
  const startup = {
    skillOffered: inventory.skills.includes("review-change"),
    commandOffered: inventory.slash_commands.includes("review-change"),
    proofRoleOffered: inventory.agents.includes("code-reviewer"),
    sha256: hash("sha256", JSON.stringify(inventory)),
  };
  assert.equal(startup.proofRoleOffered, false);
  assert.equal(startup.skillOffered, scenario !== "absent");
  assert.equal(startup.commandOffered, scenario !== "absent");

  return {
    client: "claude-code",
    version: inventory.claude_code_version,
    startup,
    allowedTools: [claudeAllowedTool],
    nativeSession: "bound",
    ...claudeSkillDelivery({
      scenario,
      requests,
      prompt,
      skillFolder,
      skill,
      referencePath,
      referenceCallId: claudeReadId,
      sessionId: launch.sessionId,
    }),
  };
}

async function observeCodex({
  project,
  skill,
  scenario,
  prompt,
}: SessionInput) {
  const env = await createHome("codex");
  const skillPath = join(project, ".agents/skills/review-change/SKILL.md");
  const referencePath = join(
    project,
    ".agents/skills/review-change/references/example-reviews.md",
  );
  await using endpoint = await openEndpoint({
    readPath:
      scenario === "explicit"
        ? referencePath
        : scenario === "natural-review"
          ? skillPath
          : undefined,
  });
  await configureProvider({ url: endpoint.url, home: env.HOME });

  const submitted =
    scenario === "explicit" ? `$review-change ${prompt}` : prompt;
  const args = deliveryArguments("read-only", submitted);
  const child = run("/opt/cli/codex", args, { cwd: project, env, timeout });
  child.child.stdin?.end();
  const { stdout } = await child;
  assert.deepEqual(endpoint.problems, []);
  const launch = readCodexLaunch(stdout);
  const delivery = codexSkillDelivery({
    requests: endpoint.requests,
    skillPath,
    project,
    prompt: submitted,
    scenario,
    skill: { ...skill, referencePath },
    threadId: launch.threadId,
  });
  const expected =
    delivery.scriptedChoice === "read-skill"
      ? delivery.skillRead
      : delivery.scriptedChoice === "read-reference"
        ? delivery.reference
        : undefined;
  verifyCodexCommand(
    expected
      ? { command: launch.command, expected }
      : { command: launch.command },
  );

  return { ...delivery, nativeSession: "bound" };
}

async function createHome(client: string) {
  const home = await mkdtemp(join("/home/test", client));
  return {
    ...process.env,
    HOME: home,
    CLAUDE_CONFIG_DIR: join(home, ".claude"),
    CODEX_HOME: join(home, ".codex"),
    XDG_CONFIG_HOME: join(home, ".config"),
    XDG_CACHE_HOME: join(home, ".cache"),
    XDG_DATA_HOME: join(home, ".local/share"),
    XDG_STATE_HOME: join(home, ".local/state"),
  };
}

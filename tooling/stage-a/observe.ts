import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { hash } from "node:crypto";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { startEndpoint, textBlocks } from "../claude/proof/endpoint.ts";
import { openEndpoint, terminalText } from "../codex/proof/endpoint.ts";
import {
  configureProvider,
  deliveryArguments,
} from "../codex/proof/session.ts";
import { verifyClaudeReference } from "./claudeReference.ts";
import { codexSkillDelivery } from "./skillDelivery.ts";

export const run = promisify(execFile);

export interface ApprovedSkill {
  readonly markdown: string;
  readonly reference: string;
}

const request = `Inspect the change below using the approved requirement. This is a scripted delivery fixture.
Requirement: An archived note stays hidden.
diff --git a/notes.txt b/notes.txt
--- a/notes.txt
+++ b/notes.txt
@@ -1 +1,2 @@
 visible note
+archived note`;
const afterRemoval = "Reply with the scripted marker.";
const claudeReadId = "fixture_read";
const timeout = 25_000;

export async function observe(input: ObservationInput) {
  const { project, skill, codexVersion } = input;
  const claude = await observeClaude({ project, skill });
  const codex = await observeCodex({ project, skill });
  return [claude, { client: "codex-cli", version: codexVersion, ...codex }];
}

interface ObservationInput {
  readonly codexVersion: string;
  readonly project: string;
  readonly skill: ApprovedSkill | undefined;
}

async function observeClaude({
  project,
  skill,
}: Omit<ObservationInput, "codexVersion">) {
  const env = await createHome("claude");
  await mkdir(env.CLAUDE_CONFIG_DIR);
  await writeFile(
    join(env.HOME, ".claude.json"),
    JSON.stringify({
      hasCompletedOnboarding: true,
      projects: { [project]: { hasTrustDialogAccepted: true } },
    }),
  );
  const referencePath = join(
    project,
    ".claude/skills/review-change/references/example-reviews.md",
  );
  const requests: Parameters<Parameters<typeof startEndpoint>[0]>[0][] = [];
  await using endpoint = await startEndpoint(async (payload) => {
    requests.push(payload);
    return skill && requests.length === 1
      ? { id: claudeReadId, name: "Read", input: { file_path: referencePath } }
      : terminalText;
  });
  const { stdout } = await run(
    "/opt/cli/claude",
    [
      "--strict-mcp-config",
      "--permission-mode",
      "default",
      "--allowedTools",
      "Read",
      "--model",
      "sonnet",
      "--no-session-persistence",
      "--verbose",
      "--output-format",
      "stream-json",
      "--setting-sources",
      "user,project,local",
      "-p",
      skill ? `/review-change ${request}` : afterRemoval,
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
  assert.match(stdout, /Scripted delivery completed\./u);
  const init = stdout
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line))
    .find((event) => event.subtype === "init");
  const inventory = z
    .object({
      claude_code_version: z.literal("2.1.357"),
      skills: z.array(z.string()),
      slash_commands: z.array(z.string()),
      agents: z.array(z.string()),
    })
    .parse(init);
  const discovery = {
    skillOffered: inventory.skills.includes("review-change"),
    commandOffered: inventory.slash_commands.includes("review-change"),
    proofRoleOffered: inventory.agents.includes("code-reviewer"),
    sha256: hash("sha256", JSON.stringify(inventory)),
  };
  assert.equal(discovery.proofRoleOffered, false);
  assert.equal(discovery.skillOffered, skill !== undefined);
  assert.equal(discovery.commandOffered, skill !== undefined);
  assert.equal(requests.length, skill ? 2 : 1);
  const client = {
    client: "claude-code",
    version: inventory.claude_code_version,
    inventory: discovery,
  };
  if (!skill) {
    return {
      ...client,
      skill: "absent",
      reference: { outcome: "not-requested" },
    };
  }

  const [delivery, followUp] = requests;
  const messages =
    delivery?.messages.flatMap(({ content }) => textBlocks(content)) ?? [];
  const header = `Base directory for this skill: ${join(project, ".claude/skills/review-change")}\n\n`;
  const footer = `\nARGUMENTS: ${request}`;
  const frames = messages.filter(
    (text) => text.startsWith(header) && text.endsWith(footer),
  );
  const [frame] = frames;
  const [, body] = skill.markdown.split(/\n---\n/u);
  const observedBody = frame?.slice(header.length, -footer.length).trim();
  assert.equal(frames.length, 1);
  assert.ok(observedBody);
  assert.equal(observedBody, body?.trim());
  const read = verifyClaudeReference({
    initial: delivery,
    followUp,
    callId: claudeReadId,
    referencePath,
    expected: skill.reference,
  });

  return {
    ...client,
    skill: "delivered",
    skillSource: {
      path: join(project, ".claude/skills/review-change/SKILL.md"),
      sha256: hash("sha256", observedBody),
    },
    prompt: { sha256: hash("sha256", request) },
    reference: read,
  };
}

async function observeCodex({
  project,
  skill,
}: Omit<ObservationInput, "codexVersion">) {
  const env = await createHome("codex");
  const skillPath = join(project, ".agents/skills/review-change/SKILL.md");
  const referencePath = join(
    project,
    ".agents/skills/review-change/references/example-reviews.md",
  );
  await using endpoint = await openEndpoint({
    referencePath: skill ? referencePath : undefined,
  });
  await configureProvider({ url: endpoint.url, home: env.HOME });

  const prompt = skill ? `$review-change ${request}` : afterRemoval;
  const args = deliveryArguments("read-only", prompt);
  const child = run("/opt/cli/codex", args, { cwd: project, env, timeout });
  child.child.stdin?.end();
  const { stdout } = await child;
  assert.match(stdout, /Scripted delivery completed\./u);
  assert.deepEqual(endpoint.problems, []);
  return codexSkillDelivery({
    requests: endpoint.requests,
    skillPath,
    prompt,
    ...(skill ? { skill: { ...skill, referencePath } } : {}),
  });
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

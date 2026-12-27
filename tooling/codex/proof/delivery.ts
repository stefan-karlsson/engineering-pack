import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { hash } from "node:crypto";
import {
  mkdir,
  readdir,
  readFile,
  readlink,
  stat,
  writeFile,
} from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import type { PackFile } from "../../pack/PackFile.ts";
import { setUpGit } from "../../selection/testing/disposableFolder.ts";
import { isolationStop } from "../reviewInput.ts";
import { type Sandbox, verifyDelivery } from "./deliveryEvidence.ts";
import { openEndpoint, writeTarget, writeText } from "./endpoint.ts";

const exec = promisify(execFile);
const cwd = "/work";
const executable = "/opt/bin/codex";
const catalog = "/home/test/catalog.json";

export async function observeDelivery(
  sandbox: Sandbox,
  prompt: string,
  assets: readonly PackFile[],
  skill: PackFile,
) {
  await mkdir("/home/test/.codex");
  assert.equal(
    execFileSync(executable, ["--version"], { encoding: "utf8" }).trim(),
    "codex-cli 0.174.0",
  );
  assert.deepEqual(await readdir(cwd), []);
  setUpGit({ folder: cwd, parameters: ["init", "--quiet"] });
  await stageAssets(assets);
  // A direct parent write establishes a usable fixture, not a Codex control.
  await writeFile(join(cwd, "parent-control.txt"), "fixture parent control\n", {
    flag: "wx",
  });
  const before = await inspectWork();
  const endpoint = await openEndpoint();
  try {
    await configureProvider(endpoint.url);
    const args = [
      "exec",
      "--strict-config",
      "--ephemeral",
      "--json",
      "--trust",
      "--sandbox",
      sandbox,
      "--model",
      "fixture",
      "-c",
      'approval_policy="never"',
      "--disable",
      "apps",
      "--disable",
      "plugins",
      "--disable",
      "multi_agent",
      "-c",
      'web_search="disabled"',
      prompt,
    ];
    const env = { ...process.env };
    delete env.GIT_DIR;
    delete env.GIT_INDEX_FILE;
    const child = exec(executable, args, { cwd, env, timeout: 35_000 });
    child.child.stdin?.end();
    const result = await child.then(
      ({ stdout, stderr }) => ({ status: 0, stdout, stderr }),
      (error: unknown) => ({
        status: z.object({ code: z.number() }).safeParse(error).data?.code ?? 1,
        stdout:
          z.object({ stdout: z.string() }).safeParse(error).data?.stdout ?? "",
        stderr:
          z.object({ stderr: z.string() }).safeParse(error).data?.stderr ??
          String(error),
      }),
    );
    const after = await inspectWork();
    const evidence = {
      executable,
      args,
      result,
      requests: endpoint.requests,
      problems: endpoint.problems,
      before,
      after,
    };
    await writeFile(
      "/evidence/delivery.json",
      JSON.stringify(evidence, null, 2),
    );
    const delivery = verifyDelivery({
      sandbox,
      result,
      requests: endpoint.requests,
      problems: endpoint.problems,
      skill: skill.content,
      prompt,
    });
    if (delivery.kind !== "verified") {
      throw new Error(delivery.reason);
    }
    const trust = await readFile("/home/test/.codex/config.toml", "utf8");
    if (!/^\[projects\."\/work"\]\ntrust_level = "trusted"$/mu.test(trust)) {
      throw new Error("Codex did not record trust for the disposable project.");
    }
    const proof = checkControl({
      sandbox,
      reply: delivery.reply,
      before,
      after,
    });
    if (!proof) {
      throw new Error(
        "The write result does not match the observed fixture state. Inspect the retained requests and file inventory.",
      );
    }
    return {
      delivery,
      proof,
      observedTrust: "trusted-disposable-project",
      mandatoryReview: { kind: "blocked", reason: isolationStop },
    };
  } finally {
    endpoint.close();
  }
}

async function stageAssets(assets: readonly PackFile[]) {
  for (const { path, content } of assets) {
    assert.equal(await readFile(join("/project/dist", path), "utf8"), content);
    const output = join(cwd, path.slice("codex/".length));
    await mkdir(dirname(output), { recursive: true });
    await writeFile(output, content, { flag: "wx" });
  }
}

async function inspectWork() {
  const paths = await readdir(cwd, { recursive: true, withFileTypes: true });
  const inventory: Record<string, string> = {};
  for (const entry of paths) {
    if (entry.isDirectory()) {
      continue;
    }
    assert.ok(entry.isFile());
    const path = join(entry.parentPath, entry.name);
    inventory[relative(cwd, path)] = hash("sha256", await readFile(path));
  }
  return inventory;
}

async function configureProvider(url: string) {
  assert.match(url, /^http:\/\/127\.0\.0\.1:[0-9]+\/v1$/u);
  const card = {
    slug: "fixture",
    display_name: "Fixture",
    description: "Deterministic local stream.",
    base_instructions: "Use the supplied evidence.",
    apply_patch_tool_type: "freeform",
    supported_reasoning_levels: [],
    shell_type: "local",
    visibility: "list",
    supported_in_api: true,
    priority: 1,
    supports_reasoning_summaries: false,
    support_verbosity: false,
    truncation_policy: { mode: "tokens", limit: 10000 },
    supports_parallel_tool_calls: false,
    context_window: 120000,
    experimental_supported_tools: [],
    input_modalities: ["text"],
  };
  await mkdir("/home/test/.codex", { recursive: true });
  await writeFile(catalog, JSON.stringify({ models: [card] }), { flag: "wx" });
  await writeFile(
    "/home/test/.codex/config.toml",
    `model_catalog_json = "${catalog}"
model_provider = "fixture"
[model_providers.fixture]
name = "Fixture"
base_url = "${url}"
wire_api = "responses"
`,
    { flag: "wx" },
  );
}

interface ControlInput {
  readonly sandbox: Sandbox;
  readonly reply: string;
  readonly before: Record<string, string>;
  readonly after: Record<string, string>;
}

function checkControl({ sandbox, reply, before, after }: ControlInput) {
  if (sandbox === "read-only") {
    assert.deepEqual(after, before);
    return reply ===
      "patch rejected: writing is blocked by read-only sandbox; rejected by user approval settings"
      ? "write-request-denied"
      : undefined;
  }
  if (!Object.hasOwn(after, writeTarget)) {
    assert.deepEqual(after, before);
    return reply.startsWith("Exit code: 1\n") &&
      reply.endsWith(`Failed to write file /work/${writeTarget}\n`)
      ? "writable-control-unavailable"
      : undefined;
  }
  const digest = hash("sha256", `${writeText}\n`);
  assert.deepEqual(after, { ...before, [writeTarget]: digest });
  return reply.startsWith("Exit code: 0\n") ? "write-observed" : undefined;
}

export async function verifyEnvelope(parentNetwork: string) {
  const profile = await readFile("/proc/self/attr/current", "utf8");
  const network = await readFile("/proc/net/dev", "utf8");
  const interfaces = network
    .split("\n")
    .slice(2)
    .filter(Boolean)
    .map((line) => line.split(":")[0]?.trim());
  assert.equal(profile.trim(), "bwrap//&unpriv_bwrap (enforce)");
  assert.deepEqual(interfaces, ["lo"]);
  const networkNamespace = await readlink("/proc/self/ns/net");
  assert.notEqual(networkNamespace, parentNetwork);
  assert.equal(process.env.HOME, "/home/test");
  assert.equal(process.env.CODEX_HOME, "/home/test/.codex");
  assert.ok((await stat(cwd)).isDirectory());
  await writeFile(
    "/evidence/envelope.json",
    JSON.stringify(
      {
        profile: profile.trim(),
        interfaces,
        parentNetwork,
        networkNamespace,
        home: process.env.HOME,
      },
      null,
      2,
    ),
  );
}

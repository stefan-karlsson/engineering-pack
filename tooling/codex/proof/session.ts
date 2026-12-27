import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Sandbox } from "./deliveryEvidence.ts";

export function deliveryArguments(sandbox: Sandbox, prompt: string) {
  return [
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
}

export async function configureProvider(input: { url: string; home: string }) {
  const { url, home } = input;
  const catalog = join(home, "catalog.json");
  const config = join(home, ".codex");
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
  await mkdir(config, { recursive: true });
  await writeFile(catalog, JSON.stringify({ models: [card] }), { flag: "wx" });
  await writeFile(
    join(config, "config.toml"),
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

import { realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { parseArgs } from "node:util";
import { distribute } from "./distribute.ts";
import { assertWorktreeRoot, canonicalize } from "./projectBoundary.ts";

const usage =
  "node tooling/distribution/main.ts apply|verify --project DIR --approved DIST --pin SHA256 [--adopt]";

try {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      project: { type: "string" },
      approved: { type: "string" },
      pin: { type: "string" },
      adopt: { type: "boolean", default: false },
    },
  });
  const [action] = positionals;
  const { project, approved, pin, adopt } = values;
  if (
    positionals.length !== 1 ||
    (action !== "apply" && action !== "verify") ||
    !project ||
    !approved ||
    !pin ||
    (action === "verify" && adopt)
  ) {
    throw new Error(usage);
  }

  const homePath = checkHomeOverride("HOME", process.env.HOME) ?? homedir();
  const claudePath = checkHomeOverride(
    "CLAUDE_CONFIG_DIR",
    process.env.CLAUDE_CONFIG_DIR,
  );
  const codexPath = checkHomeOverride("CODEX_HOME", process.env.CODEX_HOME);

  const home = await canonicalize(homePath);
  const projectPath = await realpath(project);
  const claudeHome = await canonicalize(claudePath ?? join(home, ".claude"));
  const codexHome = await canonicalize(codexPath ?? join(home, ".codex"));
  await assertWorktreeRoot(projectPath, process.env);

  const { record, changed } = await distribute({
    roots: { project: projectPath, home, claudeHome, codexHome },
    approved: await realpath(approved),
    pin,
    action,
    adopt,
  });
  console.log(
    `${changed ? "Prepared" : "Verified"} ${record.version} from ${record.source} (${record.provenance}).`,
  );
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}

function checkHomeOverride(name: string, value: string | undefined) {
  if (value !== undefined && !isAbsolute(value)) {
    throw new Error(
      `Set ${name} to the absolute path used by the client, or unset it to use the default. Empty and relative paths are ambiguous.`,
    );
  }
  return value;
}

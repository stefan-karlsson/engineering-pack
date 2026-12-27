import { realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { parseArgs } from "node:util";
import type { Ownership } from "./approvedAssets.ts";
import { distribute, readDistributionStatus, recover } from "./distribute.ts";
import { assertWorktreeRoot, canonicalize } from "./projectBoundary.ts";

const usage =
  "node tooling/distribution/main.ts apply|verify|remove|retry|rollback --project DIR --approved DIST --pin SHA256 [--adopt for apply]\nnode tooling/distribution/main.ts status --project DIR";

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
  if (positionals.length !== 1 || !project) {
    throw new Error(usage);
  }
  if (action === "status") {
    if (approved !== undefined || pin !== undefined || adopt) {
      throw new Error(usage);
    }
  } else if (
    (action !== "apply" &&
      action !== "verify" &&
      action !== "remove" &&
      action !== "retry" &&
      action !== "rollback") ||
    !approved ||
    !pin ||
    (action !== "apply" && adopt)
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

  const roots = { project: projectPath, home, claudeHome, codexHome };
  if (action === "status") {
    const record = await readDistributionStatus(roots);
    showStatus(
      record,
      record === undefined ? "Absent" : "Recorded bytes match",
    );
  } else {
    if (!approved || !pin) {
      throw new Error(usage);
    }
    const input = { roots, approved: await realpath(approved), pin };
    if (action === "retry" || action === "rollback") {
      const record = await recover({ ...input, direction: action });
      showStatus(
        record,
        action === "retry" ? "Retry complete" : "Rollback complete",
      );
    } else {
      const { record, changed } = await distribute({ ...input, action, adopt });
      if (action === "remove") {
        showStatus(undefined, changed ? "Removed" : "Already absent");
      } else {
        showStatus(record, changed ? "Prepared" : "Verified installed bytes");
      }
    }
  }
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

function showStatus(record: Ownership | undefined, outcome: string) {
  const status =
    record === undefined
      ? "No native ownership record"
      : `${record.version} from ${record.source} (${record.provenance})`;
  console.log(`${outcome}: ${status}. Client loading is unverified.`);
}

import { join } from "node:path";
import { readPackSource } from "./files/readPackSource.ts";
import { writePack } from "./files/writePack.ts";
import { assemblePack } from "./pack/assemblePack.ts";
import type { Problem } from "./pack/Problem.ts";

// pnpm runs its scripts in the repository folder.
const root = process.cwd();
const [command, ...rest] = process.argv.slice(2);

if ((command === "check" || command === "build") && rest.length === 0) {
  await run(command);
} else {
  console.error("Usage: node tooling/main.ts check|build");
  process.exitCode = 2;
}

async function run(command: "check" | "build"): Promise<void> {
  const read = await readPackSource(root);

  if (read.kind === "unreadable") {
    showProblems(read.problems);
    return;
  }

  const pack = assemblePack(read.source);

  if (pack.kind === "rejected") {
    showProblems(pack.problems);
    return;
  }

  if (command === "build") {
    const { leftoverFolder } = await writePack(join(root, "dist"), pack.files);
    console.log(`Wrote ${pack.files.length} files to dist.`);

    if (leftoverFolder !== undefined) {
      console.error(
        `The new dist is complete, but ${leftoverFolder} could not be removed. It holds what is left of the previous build. Delete it yourself.`,
      );
    }

    return;
  }

  console.log(`The pack is valid: ${pack.files.length} files.`);
}

function showProblems(problems: readonly Problem[]): void {
  for (const problem of problems) {
    console.error(`${problem.path}: ${problem.message}`);
  }

  process.exitCode = 1;
}

import { writeSync } from "node:fs";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { isAbsolute, join } from "node:path";

const { PACK_TEST_PROJECT, PACK_TEST_STOP_AT, PACK_TEST_STOP_BOUNDARY } =
  process.env;
if (
  !PACK_TEST_PROJECT ||
  !PACK_TEST_STOP_AT ||
  !isAbsolute(PACK_TEST_PROJECT) ||
  process.argv[process.argv.indexOf("--project") + 1] !== PACK_TEST_PROJECT ||
  !(
    await fs.stat(join(PACK_TEST_PROJECT, ".disposable-distribution-fixture"))
  ).isFile()
) {
  throw new Error("The interruption preload requires a disposable fixture.");
}

const stopAt = join(PACK_TEST_PROJECT, PACK_TEST_STOP_AT);
const { link, rename, unlink, rm } = fs;

fs.link = async (before, after) => {
  if (after === stopAt && PACK_TEST_STOP_BOUNDARY === "before-link") {
    stopAtBoundary(before);
  }
  await link(before, after);
  if (after === stopAt && PACK_TEST_STOP_BOUNDARY === "replace-staging") {
    const staged = String(before);
    await rename(staged, `${staged}.original`);
    await fs.writeFile(staged, "An unrelated replacement.\n", { flag: "wx" });
    writeSync(2, `Staged name: ${staged}\n`);
  }
  if (after === stopAt && PACK_TEST_STOP_BOUNDARY === "after-link") {
    stopAtBoundary(before);
  }
};

fs.rename = async (before, after) => {
  await rename(before, after);
  stopAfter(after);
};
fs.unlink = async (path) => {
  await unlink(path);
  stopAfter(path);
};
fs.rm = async (path, options) => {
  // A new file was linked. Stop before or after its staging name is cleaned up.
  const isStagingName =
    typeof path === "string" &&
    path.startsWith(`${stopAt}.`) &&
    path.endsWith(".tmp");
  if (isStagingName && PACK_TEST_STOP_BOUNDARY === "before-cleanup") {
    stopAtBoundary(path);
  }
  await rm(path, options);
  if (isStagingName && PACK_TEST_STOP_BOUNDARY === undefined) {
    stopAfter(stopAt);
  }
};
syncBuiltinESMExports();

function stopAfter(path: unknown) {
  if (path === stopAt) {
    writeSync(2, `Stopped after changing ${path}\n`);
    process.kill(process.pid, "SIGKILL");
  }
}

function stopAtBoundary(temporary: unknown) {
  writeSync(
    2,
    `Staged name: ${temporary}
`,
  );
  stopAfter(stopAt);
}

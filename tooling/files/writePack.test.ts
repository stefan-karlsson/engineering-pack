import assert from "node:assert/strict";
import { chmod, mkdir, readdir, readFile, symlink } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { createSource } from "../testing/createSource.ts";
import { writePack } from "./writePack.ts";

const oldFile = { path: "old.md", content: "Old.\n" };
const newFile = { path: "skills/alpha/SKILL.md", content: "New.\n" };

test("a build replaces every file of the build before it", async () => {
  await using folder = await createSource();
  const output = join(folder.outside, "dist");

  await writePack(output, [oldFile]);
  await writePack(output, [newFile]);

  assert.deepEqual(await readdir(output), ["skills"]);
  assert.equal(await readFile(join(output, newFile.path), "utf8"), "New.\n");
  assert.deepEqual(await readdir(folder.outside), ["dist"]);
});

test("an error while writing leaves the last successful build in place", async () => {
  await using folder = await createSource();
  const output = join(folder.outside, "dist");
  await writePack(output, [oldFile]);

  // The second file needs a folder where the first one is a file.
  await assert.rejects(
    writePack(output, [
      { path: "NOTICE", content: "Text.\n" },
      { path: "NOTICE/more.md", content: "Text.\n" },
    ]),
  );

  assert.deepEqual(await readdir(output), ["old.md"]);
  assert.deepEqual(await readdir(folder.outside), ["dist"]);
});

// The root user and Windows can remove files from a folder without write access.
const canProtectFolder =
  process.platform !== "win32" && process.getuid?.() !== 0;

test("a previous build that cannot be removed does not fail the new one", {
  skip: !canProtectFolder,
}, async () => {
  await using folder = await createSource();
  const output = join(folder.outside, "dist");
  await writePack(output, [{ path: "locked/old.md", content: "Old.\n" }]);
  await chmod(join(output, "locked"), 0o555);

  const { leftoverFolder } = await writePack(output, [newFile]);
  assert.ok(leftoverFolder);

  const previous = join(folder.outside, leftoverFolder, "previous");
  await chmod(join(previous, "locked"), 0o755);

  assert.equal(await readFile(join(output, newFile.path), "utf8"), "New.\n");
  assert.equal(
    await readFile(join(previous, "locked", "old.md"), "utf8"),
    "Old.\n",
  );
});

test("a linked output folder is left alone", async () => {
  await using folder = await createSource();
  const target = join(folder.outside, "target");
  const output = join(folder.outside, "dist");
  await mkdir(target);
  await symlink(target, output);

  await assert.rejects(writePack(output, [newFile]), /is not a regular folder/);
  assert.deepEqual(await readdir(target), []);
});

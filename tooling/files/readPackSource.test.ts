import assert from "node:assert/strict";
import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { createSource, writeSkill } from "../testing/createSource.ts";
import { readPackSource } from "./readPackSource.ts";

const findMessages = async (root: string): Promise<readonly string[]> => {
  const read = await readPackSource(root);

  return read.kind === "unreadable"
    ? read.problems
        .map((problem) => `${problem.path}: ${problem.message}`)
        .toSorted()
    : [];
};

test("a regular source is read as it is", async () => {
  await using source = await createSource();
  const read = await readPackSource(source.root);
  assert.equal(read.kind, "read");

  assert.equal(read.source.repository, "https://example.com/sample-pack");
  assert.deepEqual(read.source.skillFiles.map(({ path }) => path).toSorted(), [
    "skills/alpha/SKILL.md",
    "skills/alpha/references/more.md",
  ]);
});

test("a linked skills folder is rejected and its target stays the same", async () => {
  await using source = await createSource();
  const target = join(source.outside, "skills");
  await rename(join(source.root, "skills"), target);
  await symlink(target, join(source.root, "skills"));
  const before = await readdir(target, { recursive: true });

  assert.deepEqual(await findMessages(source.root), [
    "skills: Make this a regular folder. It is missing, a file or a symbolic link.",
  ]);
  assert.deepEqual(await readdir(target, { recursive: true }), before);
});

for (const path of [
  "LICENSE",
  "NOTICE",
  "package.json",
  "skills/alpha/SKILL.md",
  "skills/alpha/references",
]) {
  test(`a symbolic link at ${path} is rejected`, async () => {
    await using source = await createSource();
    const target = join(source.outside, "target");
    await rename(join(source.root, path), target);
    await symlink(target, join(source.root, path));

    assert.deepEqual(await findMessages(source.root), [
      `${path}: Replace this symbolic link with a regular file or folder.`,
    ]);
  });
}

test("each text that cannot ship unchanged gets its own correction", async () => {
  await using source = await createSource({
    NOTICE: " \n",
    "skills/alpha/bytes.md": Buffer.from([0xff, 0xfe]),
    "skills/alpha/mark.md": "\uFEFFText.\n",
    "skills/alpha/windows.md": "One\r\nTwo\r\n",
    "skills/alpha/run.sh": "echo hello\n",
  });

  assert.deepEqual(await findMessages(source.root), [
    "NOTICE: Fill in this file. It is empty.",
    "skills/alpha/bytes.md: Save this file as UTF-8 text.",
    "skills/alpha/mark.md: Save this file as UTF-8 without a byte order mark.",
    "skills/alpha/run.sh: Remove this file. A skill holds only Markdown files with names that end in .md.",
    "skills/alpha/windows.md: Save this file with LF line endings.",
  ]);
});

test("content that Git ignores is rejected", async () => {
  await using source = await createSource({
    "skills/alpha/dist/local.md": "Local.\n",
    "skills/node_modules/package/SKILL.md": writeSkill("package"),
  });

  assert.deepEqual(
    await findMessages(source.root),
    ["skills/alpha/dist", "skills/node_modules"].map(
      (path) =>
        `${path}: Remove or rename this. Git ignores this name, so its content would not be reviewed.`,
    ),
  );
});

test("the names that Git ignores are the ones the reader knows about", async () => {
  const ignored = (await readFile(".gitignore", "utf8")).trim().split("\n");

  assert.deepEqual(ignored, ["node_modules/", "dist/", ".dist-*/"]);
});

test("a missing or malformed input is reported with its path", async () => {
  await using source = await createSource({ "package.json": "{" });
  await rm(join(source.root, "NOTICE"));
  await rm(join(source.root, "skills"), { recursive: true });

  assert.deepEqual(await findMessages(source.root), [
    "NOTICE: Add this file.",
    "package.json: Correct the JSON.",
    "skills: Make this a regular folder. It is missing, a file or a symbolic link.",
  ]);
});

test("a folder in place of a legal file is rejected", async () => {
  await using source = await createSource();
  await rm(join(source.root, "LICENSE"));
  await mkdir(join(source.root, "LICENSE"));
  await writeFile(join(source.root, "LICENSE", "text.md"), "Text.\n");

  assert.deepEqual(await findMessages(source.root), [
    "LICENSE: Replace this folder with a file.",
  ]);
});

test("each field of package.json that ships gets its own correction", async () => {
  await using source = await createSource({
    "package.json": JSON.stringify({ version: " ", license: "MIT" }),
  });

  assert.deepEqual(await findMessages(source.root), [
    'package.json: Add "name". Write "version" as three numbers with dots, such as 1.2.3. Set "license" to "Apache-2.0". Add "repository".',
  ]);
});

const createSourceAt = (url: string) =>
  createSource({
    "package.json": JSON.stringify({
      name: "sample-pack",
      version: "1.2.3",
      license: "Apache-2.0",
      repository: { url },
    }),
  });

test("a repository address with a port ships as it is written", async () => {
  await using source = await createSourceAt("https://example.com:8443/pack");
  const read = await readPackSource(source.root);
  assert.equal(read.kind, "read");

  assert.equal(read.source.repository, "https://example.com:8443/pack");
});

const wrongAddresses = [
  "https://bad:port",
  "https://example.com:99999/pack",
  "http://example.com/pack",
  " https://example.com/pack",
];

for (const url of wrongAddresses) {
  test(`the repository address ${JSON.stringify(url)} is rejected`, async () => {
    await using source = await createSourceAt(url);

    assert.deepEqual(await findMessages(source.root), [
      'package.json: Write the "repository" "url" as an https URL.',
    ]);
  });
}

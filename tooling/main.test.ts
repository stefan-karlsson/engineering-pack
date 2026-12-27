import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { hash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { test } from "node:test";
import { createSource, writeSkill } from "./testing/createSource.ts";

const main = join(import.meta.dirname, "main.ts");
const exampleSkillPath = "skills/clarify-handoff/SKILL.md";
const exampleSkill = await readFile(
  join(import.meta.dirname, "examples", "clarify-handoff", "SKILL.md"),
);

const run = (root: string, ...options: readonly string[]) => {
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [main, ...options],
    { cwd: root, encoding: "utf8" },
  );

  return { status, stdout, stderr };
};

test("pnpm check validates the pack before anything else can fail", async () => {
  const { scripts } = JSON.parse(await readFile("package.json", "utf8"));

  assert.match(scripts.check, /^node tooling\/main\.ts check && /);
});

test("a build writes what provenance.json lists, with the right digests", async () => {
  await using source = await createSource();

  assert.deepEqual(run(source.root, "build"), {
    status: 0,
    stdout: "Wrote 5 files to dist.\n",
    stderr: "",
  });

  const output = join(source.root, "dist");
  const entries = await readdir(output, {
    recursive: true,
    withFileTypes: true,
  });
  const written = await Promise.all(
    entries
      .filter((entry) => entry.isFile() && entry.name !== "provenance.json")
      .map(async (entry) => {
        const path = join(entry.parentPath, entry.name);

        return {
          path: relative(output, path).split(sep).join("/"),
          sha256: hash("sha256", await readFile(path)),
        };
      }),
  );
  const provenance = JSON.parse(
    await readFile(join(output, "provenance.json"), "utf8"),
  );

  assert.deepEqual(
    provenance.files,
    written.toSorted((left, right) => (left.path < right.path ? -1 : 1)),
  );
  assert.equal(written.length, 4);
});

test("the documented skill passes the check and builds unchanged", async () => {
  await using source = await createSource({ [exampleSkillPath]: exampleSkill });

  assert.deepEqual(run(source.root, "check"), {
    status: 0,
    stdout: "The pack is valid: 8 files.\n",
    stderr: "",
  });
  assert.deepEqual(run(source.root, "build"), {
    status: 0,
    stdout: "Wrote 8 files to dist.\n",
    stderr: "",
  });
  assert.deepEqual(
    await readFile(join(source.root, "dist", exampleSkillPath)),
    exampleSkill,
  );
});

const mistakes = {
  "the documented skill with a mismatched name": {
    changes: {
      [exampleSkillPath]: exampleSkill
        .toString("utf8")
        .replace("name: clarify-handoff\n", "name: clarify-handoffs\n"),
    },
    stderr:
      'skills/clarify-handoff/SKILL.md: The name "clarify-handoffs" differs from the folder name. Rename one so they match.\n',
  },
  "invalid metadata": {
    changes: {
      "skills/alpha/SKILL.md": writeSkill("alpha").replace("Apache-2.0", "MIT"),
    },
    stderr: 'skills/alpha/SKILL.md: Set "license" to "Apache-2.0".\n',
  },
  "a broken reference": {
    changes: {
      "skills/alpha/SKILL.md": writeSkill("alpha", "[None](none.md)"),
    },
    stderr:
      'skills/alpha/SKILL.md: The link "none.md" is broken: skills/alpha/none.md does not exist. Correct the link or add the file.\n',
  },
  "a duplicate name": {
    changes: { "skills/beta/SKILL.md": writeSkill("alpha") },
    stderr: [
      'skills/alpha/SKILL.md: The name "alpha" is also used by skills/beta/SKILL.md. Give each skill its own name.\n',
      'skills/beta/SKILL.md: The name "alpha" differs from the folder name. Rename one so they match.\n',
      'skills/beta/SKILL.md: The name "alpha" is also used by skills/alpha/SKILL.md. Give each skill its own name.\n',
    ].join(""),
  },
};

for (const [mistake, { changes, stderr }] of Object.entries(mistakes)) {
  test(`${mistake} fails with only its correction, and nothing is built`, async () => {
    await using source = await createSource(changes);
    const failure = { status: 1, stdout: "", stderr };

    assert.deepEqual(run(source.root, "check"), failure);
    assert.deepEqual(run(source.root, "build"), failure);
    assert.ok(!(await readdir(source.root)).includes("dist"));
  });
}

test("an unknown command shows how to use the tool", async () => {
  await using source = await createSource();

  assert.deepEqual(run(source.root, "publish"), {
    status: 2,
    stdout: "",
    stderr: "Usage: node tooling/main.ts check|build\n",
  });
});

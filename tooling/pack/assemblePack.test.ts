import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { test } from "node:test";
import { apacheLicense, writeSkill } from "../testing/createSource.ts";
import { assemblePack, type PackSource } from "./assemblePack.ts";
import type { PackFile } from "./PackFile.ts";

const file = (path: string, content: string): PackFile => ({ path, content });

const toSource = (...skillFiles: readonly PackFile[]): PackSource => ({
  name: "sample-pack",
  version: "1.2.3",
  repository: "https://example.com/sample-pack",
  license: apacheLicense,
  notice: "Notice text\n",
  skillFiles,
});

const findMessages = (
  ...skillFiles: readonly PackFile[]
): readonly string[] => {
  const pack = assemblePack(toSource(...skillFiles));

  return pack.kind === "rejected"
    ? pack.problems.map((problem) => `${problem.path}: ${problem.message}`)
    : [];
};

const alphaWith = (body: string) =>
  file("skills/alpha/SKILL.md", writeSkill("alpha", body));

const alpha = alphaWith("Read [more](references/more.md).");
const more = file("skills/alpha/references/more.md", "Text.\n");
const beta = file("skills/beta/SKILL.md", writeSkill("beta"));

test("a pack lists every file it carries with the right digest", () => {
  const source = toSource(alpha, more, beta);
  const pack = assemblePack(source);
  assert.equal(pack.kind, "assembled");

  const [provenance, ...files] = pack.files;

  assert.deepEqual(files, [
    file("skills/alpha/LICENSE", source.license),
    file("skills/alpha/NOTICE", source.notice),
    alpha,
    more,
    file("skills/beta/LICENSE", source.license),
    file("skills/beta/NOTICE", source.notice),
    beta,
  ]);
  assert.equal(provenance?.path, "provenance.json");
  assert.deepEqual(JSON.parse(provenance.content), {
    name: "sample-pack",
    version: "1.2.3",
    source: "https://example.com/sample-pack",
    license: "Apache-2.0",
    files: files.map(({ path, content }) => ({
      path,
      sha256: hash("sha256", content),
    })),
  });
});

test("the order in which files are read does not change the pack", () => {
  assert.deepEqual(
    assemblePack(toSource(beta, more, alpha)),
    assemblePack(toSource(alpha, more, beta)),
  );
});

const changedLicenses = {
  "another licence": "MIT License\n",
  "only the heading": "Apache License\nVersion 2.0, January 2004\n",
  "a missing last line": apacheLicense.trimEnd(),
};

for (const [change, license] of Object.entries(changedLicenses)) {
  test(`a licence file with ${change} is rejected`, () => {
    assert.deepEqual(assemblePack({ ...toSource(beta), license }), {
      kind: "rejected",
      problems: [
        {
          path: "LICENSE",
          message:
            "Restore the unchanged Apache License 2.0 text from https://www.apache.org/licenses/LICENSE-2.0.txt.",
        },
      ],
    });
  });
}

test("two skills with one name are both named in the errors", () => {
  const copy = file("skills/beta-copy/SKILL.md", writeSkill("beta"));

  assert.deepEqual(findMessages(beta, copy), [
    'skills/beta-copy/SKILL.md: The name "beta" differs from the folder name. Rename one so they match.',
    'skills/beta-copy/SKILL.md: The name "beta" is also used by skills/beta/SKILL.md. Give each skill its own name.',
    'skills/beta/SKILL.md: The name "beta" is also used by skills/beta-copy/SKILL.md. Give each skill its own name.',
  ]);
});

test("a second definition inside a skill is rejected", () => {
  const nested = "skills/beta/references/beta/SKILL.md";

  assert.deepEqual(findMessages(beta, file(nested, writeSkill("beta"))), [
    `${nested}: Rename this file, or move it to its own skill folder. A skill has one definition: skills/beta/SKILL.md.`,
  ]);
});

test("a folder without SKILL.md and a file outside a skill folder are rejected", () => {
  assert.deepEqual(
    findMessages(
      beta,
      file("skills/gamma/guide.md", "Text.\n"),
      file("skills/notes.md", "Text.\n"),
    ),
    [
      "skills/gamma: Add a SKILL.md file. The name is case-sensitive.",
      "skills/notes.md: Move this file into a skill folder.",
    ],
  );
});

const clashes = {
  "a folder with the name of a generated file": {
    path: "skills/beta/NOTICE/more.md",
    message:
      "Rename this path. It clashes with skills/beta/NOTICE, which the pack also contains.",
  },
  "a generated name in other letter case": {
    path: "skills/beta/license/more.md",
    message:
      "Rename this path. It clashes with skills/beta/LICENSE, which the pack also contains.",
  },
  "a file name that differs only in letter case": {
    path: "skills/beta/Guide.md",
    message:
      "Rename this path. It clashes with skills/beta/guide.md, which the pack also contains.",
  },
  "a folder name that differs only in letter case": {
    path: "skills/beta/References/b.md",
    message:
      "Rename this path. It clashes with skills/beta/references, which the pack also contains.",
  },
  "a space in a file name": {
    path: "skills/beta/guide 1.md",
    message:
      "Rename this path. Use only letters, digits, dots, hyphens and underscores, and start and end each name with a letter or digit.",
  },
};

for (const [clash, { path, message }] of Object.entries(clashes)) {
  test(`${clash} is rejected`, () => {
    const pack = assemblePack(
      toSource(
        beta,
        file("skills/beta/guide.md", "Text.\n"),
        file("skills/beta/references/a.md", "Text.\n"),
        file(path, "Text.\n"),
      ),
    );

    assert.deepEqual(pack, { kind: "rejected", problems: [{ path, message }] });
  });
}

for (const name of [
  "AUX.md",
  "nul.md",
  "com1.md",
  "LPT2.notes.md",
  "CON/a.md",
]) {
  test(`the Windows device name in ${name} is rejected`, () => {
    const path = `skills/beta/${name}`;

    assert.deepEqual(findMessages(beta, file(path, "Text.\n")), [
      `${path}: Rename this path. Windows does not allow the names CON, PRN, AUX, NUL, COM1 to COM9 and LPT1 to LPT9, with or without an ending.`,
    ]);
  });
}

test("a name that only starts like a Windows device name is accepted", () => {
  const files = ["console.md", "com10.md", "null.md"].map((name) =>
    file(`skills/beta/${name}`, "Text.\n"),
  );

  assert.deepEqual(findMessages(beta, ...files), []);
});

const goodLinks = [
  "references/more.md",
  "./references/more.md",
  "references/../SKILL.md",
  "https://example.com/a%20b?c=d#e",
  "mailto:someone@example.com",
];

for (const link of goodLinks) {
  test(`the link ${link} is accepted`, () => {
    assert.deepEqual(findMessages(alphaWith(`Read [it](${link}).`), more), []);
  });
}

test("a reference file can link back to its skill", () => {
  const back = file(more.path, "Back to [it](../SKILL.md).\n");

  assert.deepEqual(findMessages(alpha, back), []);
});

test("a link inside a code block is text, not a reference", () => {
  const body = "```md\n[missing](missing.md)\n```";

  assert.deepEqual(findMessages(alphaWith(body)), []);
});

const badLinks = {
  "references/none.md":
    /is broken: skills\/alpha\/references\/none\.md does not exist/,
  "none/../SKILL.md": /is broken: skills\/alpha\/none does not exist/,
  "../beta/SKILL.md": /leaves the skill folder/,
  "../alpha/SKILL.md": /leaves the skill folder/,
  "SKILL.md#part": /points at a heading/,
  "file:///missing.md": /is not allowed/,
  "file://host/missing.md": /is not allowed/,
  "ftp://example.com/guide.md": /is not allowed/,
  "C:/outside.md": /is not allowed/,
  "/etc/outside.md": /is not allowed/,
  "//example.com/outside.md": /is not allowed/,
  "references/more%2Emd": /is not allowed/,
};

for (const [link, expected] of Object.entries(badLinks)) {
  test(`the link ${link} is rejected`, () => {
    const [message, ...others] = findMessages(
      alphaWith(`Read [it](${link}).`),
      more,
      beta,
    );

    assert.match(message ?? "", expected);
    assert.deepEqual(others, []);
  });
}

test("links written as definitions or HTML are checked too", () => {
  const body = '[more]: none.md\n\nSee <img src="none.png">.';

  assert.deepEqual(findMessages(alphaWith(body)), [
    'skills/alpha/SKILL.md: The link "none.md" is broken: skills/alpha/none.md does not exist. Correct the link or add the file.',
    "skills/alpha/SKILL.md: Write HTML links and images as Markdown.",
  ]);
});

const withDescription = (description: string, body: string) =>
  file(
    "skills/alpha/SKILL.md",
    writeSkill("alpha", body).replace("Does one thing.", description),
  );

test("metadata that looks like a code block does not hide a broken link", () => {
  const description = "|-\n  Does one thing.\n  ```diff";

  assert.deepEqual(findMessages(withDescription(description, "[a](none.md)")), [
    'skills/alpha/SKILL.md: The link "none.md" is broken: skills/alpha/none.md does not exist. Correct the link or add the file.',
  ]);
});

test("metadata that looks like a link is not checked, and ships unchanged", () => {
  const skill = withDescription('"Checks [a](none.md)."', "Text.");
  const pack = assemblePack(toSource(skill));
  assert.equal(pack.kind, "assembled");

  assert.deepEqual(pack.files.at(-1), skill);
});

test("wrong metadata and a broken link are reported together", () => {
  const skill = alphaWith("[a](none.md)");
  const content = skill.content.replace("Apache-2.0", "MIT");

  assert.deepEqual(findMessages({ ...skill, content }), [
    'skills/alpha/SKILL.md: Set "license" to "Apache-2.0".',
    'skills/alpha/SKILL.md: The link "none.md" is broken: skills/alpha/none.md does not exist. Correct the link or add the file.',
  ]);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { parseSkillFile } from "./parseSkillFile.ts";

const path = "skills/alpha/SKILL.md";

const findMessages = (content: string): readonly string[] =>
  parseSkillFile({ path, content }).problems.map((problem) => problem.message);

const withMetadata = (...lines: readonly string[]): string =>
  `---\n${lines.join("\n")}\n---\n\nText.\n`;

const withField = (line: string): string => {
  const fields = ["name: alpha", "description: Text.", "license: Apache-2.0"];
  const [field] = line.split(":");

  return withMetadata(
    ...fields.filter((other) => !other.startsWith(`${field}:`)),
    line,
  );
};

test("every field that is wrong is reported with a correction", () => {
  assert.deepEqual(
    findMessages(
      withMetadata("name: Alpha_1", "allowed-tools: Bash", "license: MIT"),
    ),
    [
      'Write "name" in lowercase letters and digits, with single hyphens between words.',
      'Add a "description" in text that says what the skill does and when to use it.',
      'Set "license" to "Apache-2.0".',
      'Remove "allowed-tools" from the metadata. This pack uses only: name, description, license, compatibility, metadata.',
    ],
  );
});

test("the metadata ends at the first closing line and the rest is the body", () => {
  const { metadata, body } = parseSkillFile({
    path,
    content: `${withField("name: alpha")}---\nMore.\n`,
  });

  assert.equal(metadata?.name, "alpha");
  assert.equal(body, "\nText.\n---\nMore.\n");
});

const wrongDelimiters = {
  "no metadata": "# Alpha\n",
  "no closing line": "---\nname: alpha\n",
  "an opening line with a space": `--- \n${withField("name: alpha").slice(4)}`,
  "a closing line with a space": withField("name: alpha").replace(
    "\n---\n",
    "\n--- \n",
  ),
};

for (const [mistake, content] of Object.entries(wrongDelimiters)) {
  test(`a file with ${mistake} is rejected`, () => {
    assert.deepEqual(findMessages(content), [
      'Start the file with a line "---", then the metadata, then another line "---". Write nothing else on those two lines.',
    ]);
  });
}

test("empty metadata is rejected, also when more metadata follows it", () => {
  assert.deepEqual(findMessages(`---\n${withField("name: alpha")}`), [
    'Write the metadata as YAML fields, such as "name: review-change".',
  ]);
});

test("a file with nothing below the metadata is rejected", () => {
  assert.deepEqual(
    findMessages(withField("name: alpha").replace("\nText.\n", "\n")),
    ["Add the instructions below the metadata."],
  );
});

const wrongYaml = {
  "a repeated field": {
    line: "license: Apache-2.0\nlicense: Apache-2.0",
    message: "Correct the YAML on line 5: Map keys must be unique",
  },
  "an alias": {
    line: "name: *notDefined",
    message:
      'Replace "*notDefined" on line 4 with its value, or put it in quotes. This pack does not use YAML aliases.',
  },
  "a value that is not text": {
    line: "metadata:\n  version: 1.0",
    message: 'Put every "metadata" value in quotes.',
  },
};

for (const [mistake, { line, message }] of Object.entries(wrongYaml)) {
  test(`${mistake} is rejected`, () => {
    assert.deepEqual(findMessages(withField(line)), [message]);
  });
}

const wrongNames = [
  "42: a",
  "true: a",
  "null: a",
  "? [a, b]\n  : c",
  "? {a: b}\n  : c",
];

for (const name of wrongNames) {
  test(`the metadata name in ${JSON.stringify(name)} is rejected`, () => {
    assert.deepEqual(findMessages(withField(`metadata:\n  ${name}`)), [
      "Write the name on line 6 as text. Put a number, true, false or null in quotes, and do not use a list or fields as a name.",
    ]);
  });
}

for (const tag of ["!!str", "!!int", "!unknown", "!"]) {
  test(`a value with the tag ${tag} is rejected`, () => {
    assert.deepEqual(findMessages(withField(`name: ${tag} alpha`)), [
      'Remove the YAML tag on line 4. This pack uses no tags, such as "!!str".',
    ]);
  });
}

test("the description is measured as it ships, spaces included", () => {
  const longest = "x".repeat(1022);

  assert.deepEqual(findMessages(withField(`description: "${longest}  "`)), []);
  assert.deepEqual(findMessages(withField(`description: "${longest}   "`)), [
    'Shorten "description" to 1024 characters, spaces included.',
  ]);
});

test("a character outside the basic plane counts once", () => {
  const longest = "\u{1F600}".repeat(1024);

  assert.deepEqual(findMessages(withField(`description: "${longest}"`)), []);
});

test("a blank description or compatibility is rejected", () => {
  assert.match(
    findMessages(withField('description: "  "'))[0] ?? "",
    /^Fill in "description"/,
  );
  assert.deepEqual(findMessages(withField('compatibility: "  "')), [
    'Fill in "compatibility" or remove it.',
  ]);
});

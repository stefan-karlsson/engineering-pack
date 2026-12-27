import assert from "node:assert/strict";
import { test } from "node:test";
import { Ajv2020 } from "ajv/dist/2020.js";
import { z } from "zod";
import { Provenance } from "./Provenance.ts";

// The JSON Schema is made here, for this comparison only. It is not published.
const matchesJsonSchema = new Ajv2020().compile(z.toJSONSchema(Provenance));

const file = { path: "skills/alpha/SKILL.md", sha256: "0f".repeat(32) };
const valid = {
  name: "sample-pack",
  version: "1.2.3",
  source: "https://example.com/sample-pack",
  license: "Apache-2.0",
  files: [file],
};
const { version: _version, ...withoutVersion } = valid;

const accepted = {
  "a full record": valid,
  "a version before release": { ...valid, version: "1.0.0-draft.1" },
  "several files": { ...valid, files: [file, file] },
  "a Codex repository skill": {
    ...valid,
    files: [{ ...file, path: "codex/.agents/skills/review-change/SKILL.md" }],
  },
  "a Codex review launcher": {
    ...valid,
    files: [{ ...file, path: "codex/.codex/review-change.sh" }],
  },
  "Claude Code skill and proof role": {
    ...valid,
    files: [
      { ...file, path: "claude/.claude/skills/review-change/SKILL.md" },
      { ...file, path: "claude/proof/agents/code-reviewer.md" },
    ],
  },
};

const rejected = {
  "text in place of a record": "sample-pack",
  "a missing field": withoutVersion,
  "an unknown field": { ...valid, commit: "4f2c9ab" },
  "a blank name": { ...valid, name: " " },
  "a blank version": { ...valid, version: " " },
  "a version in words": { ...valid, version: "latest" },
  "a version that is a number": { ...valid, version: 1 },
  "a source without https": { ...valid, source: "http://example.com/a" },
  "another licence": { ...valid, license: "MIT" },
  "no files": { ...valid, files: [] },
  "a file outside the skills": { ...valid, files: [{ ...file, path: "a.md" }] },
  "a role in the Claude Code skills distribution": {
    ...valid,
    files: [{ ...file, path: "claude/.claude/agents/code-reviewer.md" }],
  },
  "a Codex project configuration": {
    ...valid,
    files: [{ ...file, path: "codex/.codex/config.toml" }],
  },
  "a short digest": { ...valid, files: [{ ...file, sha256: "0f" }] },
  "a digest in capitals": {
    ...valid,
    files: [{ ...file, sha256: "0F".repeat(32) }],
  },
  "an unknown field in a file": { ...valid, files: [{ ...file, size: 1 }] },
};

for (const [description, value] of Object.entries(accepted)) {
  test(`Zod and JSON Schema both accept ${description}`, () => {
    assert.equal(Provenance.safeParse(value).success, true);
    assert.equal(matchesJsonSchema(value), true);
  });
}

for (const [description, value] of Object.entries(rejected)) {
  test(`Zod and JSON Schema both reject ${description}`, () => {
    assert.equal(Provenance.safeParse(value).success, false);
    assert.equal(matchesJsonSchema(value), false);
  });
}

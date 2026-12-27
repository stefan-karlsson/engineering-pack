import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";

const launcher = join(import.meta.dirname, "isolated.sh");

test("invalid invocation conditions exit with an actionable diagnostic", () => {
  const cases = [
    { args: [], expected: /Pass exactly one mode/ },
    { args: ["unknown"], expected: /Unknown mode/ },
    { args: ["report"], expected: /Set EP_APPROVED/ },
  ];
  for (const { args, expected } of cases) {
    const result = spawnSync("/bin/bash", [launcher, ...args], {
      encoding: "utf8",
      env: { PATH: "/usr/bin:/bin" },
    });
    assert.equal(result.status, 3);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /Independent Codex review is unavailable/);
    assert.match(result.stderr, expected);
  }
});

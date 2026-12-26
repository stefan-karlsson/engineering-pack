import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";

import { runControl } from "../disposableFolder.ts";
import { assertSameAnswer } from "./assertSameAnswer.ts";
import { createHistory } from "./createHistory.ts";

// The acceptance command uses this comparison. These cases need no commits.

test("only an exit code that says so counts as nothing found", async () => {
  await using history = await createHistory({
    format: "sha1",
    kind: "stand-in",
  });
  const { folder, gitFolder, ids } = history;
  const pipe = join(gitFolder, "shallow");

  const missing = runControl({
    folder,
    parameters: ["rev-parse", "--verify", "--quiet", "no-such-name"],
  });
  const failed = runControl({
    folder,
    parameters: ["merge-base", "--all", ids.main, ids.pinned],
  });
  execFileSync("mkfifo", [pipe]);
  const stopped = runControl({
    folder,
    parameters: ["rev-parse", "--is-shallow-repository"],
    timeLimit: 300,
  });
  await rm(pipe);

  // The failed command has empty output too, so only its exit code tells.
  assert.ok(failed.kind === "ended" && failed.output === "");
  assertSameAnswer({ simulated: "", real: missing });
  assert.throws(
    () => assertSameAnswer({ simulated: "", real: failed }),
    /ended with 128/,
  );
  assert.throws(
    () => assertSameAnswer({ simulated: "", real: stopped }),
    /ran out of time/,
  );
});

test("the output has to match as well as the exit code", () => {
  const real = {
    kind: "ended",
    exitCode: 0,
    output: "b\na\n",
    errorText: "",
  } as const;

  assertSameAnswer({ simulated: "a\nb\n", real });
  for (const simulated of ["a\n", ""]) {
    assert.throws(() => assertSameAnswer({ simulated, real }));
  }
  assert.throws(
    () => assertSameAnswer({ simulated: undefined, real }),
    /simulation has no answer/,
  );
  assert.throws(() =>
    assertSameAnswer({ simulated: "a\nb\n", real: { ...real, exitCode: 1 } }),
  );
});

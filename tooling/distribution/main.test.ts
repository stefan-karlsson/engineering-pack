import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { createSource } from "../testing/createSource.ts";

test("rejects relative and empty client homes from either working directory", async () => {
  await using source = await createSource();
  const client = join(source.outside, "client");
  await mkdir(client);
  const errors = [];
  for (const name of ["HOME", "CLAUDE_CONFIG_DIR", "CODEX_HOME"]) {
    for (const value of ["", "./private-home"]) {
      for (const action of [["apply"], ["apply", "--adopt"], ["verify"]]) {
        for (const cwd of [source.root, client]) {
          const result = spawnSync(
            process.execPath,
            [
              join(import.meta.dirname, "main.ts"),
              ...action,
              "--project",
              client,
              "--approved",
              source.root,
              "--pin",
              "0".repeat(64),
            ],
            {
              cwd,
              env: {
                PATH: process.env.PATH,
                HOME: source.outside,
                [name]: value,
              },
              encoding: "utf8",
            },
          );
          if (
            result.status !== 1 ||
            !result.stderr.includes(`Set ${name} to the absolute path`)
          ) {
            errors.push({
              name,
              value,
              action,
              cwd,
              status: result.status,
              stderr: result.stderr,
            });
          }
        }
      }
    }
  }

  assert.deepEqual(errors, []);
  assert.deepEqual(await readdir(client), []);
});

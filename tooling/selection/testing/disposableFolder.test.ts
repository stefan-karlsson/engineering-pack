import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { test } from "node:test";

const helper = JSON.stringify(
  new URL("./disposableFolder.ts", import.meta.url).href,
);

const endings = [
  { name: "is ended early", ending: "process.exit(1);" },
  { name: "fails", ending: 'throw new Error("on purpose");' },
  { name: "is interrupted", ending: 'process.kill(process.pid, "SIGINT");' },
  { name: "is stopped", ending: 'process.kill(process.pid, "SIGTERM");' },
];

for (const { name, ending } of endings) {
  test(`a folder is removed when its test process ${name}`, () => {
    const script = `
      import { existsSync } from "node:fs";
      const { createDisposableFolder } = await import(${helper});
      const { path } = await createDisposableFolder();
      console.log(existsSync(path) ? path : "no folder");
      setTimeout(() => {}, 60_000);
      ${ending}
    `;

    const { stdout, status } = spawnSync(
      process.execPath,
      ["--input-type=module", "--eval", script],
      { encoding: "utf8", timeout: 30_000 },
    );

    assert.match(stdout, /change-selection-/);
    assert.equal(status, 1);
    assert.equal(existsSync(stdout.trim()), false);
  });
}

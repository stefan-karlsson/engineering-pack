import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { hash } from "node:crypto";
import { test } from "node:test";
import { readPackSource } from "../files/readPackSource.ts";
import { codexLauncherPath, isolationStop } from "../pack/assembleCodexPack.ts";
import { assemblePack } from "../pack/assemblePack.ts";
import { Provenance } from "../pack/Provenance.ts";

test("the installed Codex pack carries the original skill and an independent route gate", async () => {
  const read = await readPackSource(process.cwd());
  assert.equal(read.kind, "read");
  const pack = assemblePack(read.source);
  assert.equal(pack.kind, "assembled");
  const [manifest, ...files] = pack.files;
  assert.ok(manifest);
  const native = files.filter(({ path }) => path.startsWith("codex/"));
  const portable = files.filter(({ path }) =>
    path.startsWith("skills/review-change/"),
  );

  assert.ok(portable.length > 0);
  assert.deepEqual(
    native.filter(({ path }) => path.startsWith("codex/.agents/")),
    portable.map(({ path, content }) => ({
      path: `codex/.agents/${path}`,
      content,
    })),
  );
  const launcher = native.find(({ path }) => path === codexLauncherPath);
  assert.ok(launcher);
  assert.equal(native.length, portable.length + 1);
  const stop = spawnSync("/bin/sh", ["-s", "--", "base", "head"], {
    input: launcher.content,
    encoding: "utf8",
    env: { PATH: "/no-programs" },
  });
  assert.equal(stop.status, 3);
  assert.equal(stop.stdout, "");
  assert.equal(stop.stderr, `${isolationStop}\n`);
  const provenance = Provenance.parse(JSON.parse(manifest.content));
  assert.deepEqual(
    provenance.files.filter(({ path }) => path.startsWith("codex/")),
    native.map(({ path, content }) => ({
      path,
      sha256: hash("sha256", content),
    })),
  );
});

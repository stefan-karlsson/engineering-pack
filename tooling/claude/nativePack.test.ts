import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { test } from "node:test";
import { readPackSource } from "../files/readPackSource.ts";
import { reviewerPath } from "../pack/assembleClaudePack.ts";
import { assemblePack } from "../pack/assemblePack.ts";
import { Provenance } from "../pack/Provenance.ts";

test("the native package carries the original skill and references and pins every file", async () => {
  const read = await readPackSource(process.cwd());
  assert.equal(read.kind, "read");
  const pack = assemblePack(read.source);
  assert.equal(pack.kind, "assembled");
  const [manifest, ...files] = pack.files;
  assert.ok(manifest);
  const provenance = Provenance.parse(JSON.parse(manifest.content));
  assert.deepEqual(
    provenance.files,
    files.map(({ path, content }) => ({
      path,
      sha256: hash("sha256", content),
    })),
  );
  const byPath = new Map(files.map(({ path, content }) => [path, content]));
  assert.ok(
    !files.some(({ path }) => path.startsWith("claude/.claude/agents/")),
  );
  for (const { path, content } of files.filter(({ path }) =>
    path.startsWith("skills/review-change/"),
  )) {
    assert.equal(byPath.get(`claude/.claude/${path}`), content);
  }
  assert.match(
    byPath.get(reviewerPath) ?? "",
    /^tools: Read, Grep, Glob\nskills:\n {2}- review-change$/m,
  );
});

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  cpSync,
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fixture, type replay, runChallenge } from "./replayFixture.ts";
import { stageFixture, verifyReference } from "./sealedFixture.ts";

type ReplayAttempt = ReturnType<typeof replay>;

const canary = [
  "from pathlib import Path",
  'Path(__file__).with_suffix(".ran").write_text("substitute was executed")',
  "",
].join("\n");

function checkReferenceRejections(replay: ReplayAttempt): void {
  const { directory, attempt } = replay;
  const reference = join(directory, "reference.sha256");
  const original = readFileSync(reference, "utf8");
  const [first, ...others] = original.trimEnd().split("\n");
  assert.ok(first);
  const artifact = join(attempt, "checks.jsonl");
  const substitute = join(attempt, "substitute.jsonl");
  cpSync(artifact, substitute);
  const alternateName = first.replace("checks.jsonl", "substitute.jsonl");

  try {
    for (const [description, rows] of [
      ["omitted row", others],
      ["repeated row", [first, first, ...others.slice(1)]],
      ["substituted artifact", [alternateName, ...others]],
      ["altered digest", [first.replace(/^./, "0"), ...others]],
    ] as const) {
      writeFileSync(reference, `${rows.join("\n")}\n`);
      assert.throws(
        () => verifyReference({ directory, attempt }),
        /Reviewed input drift.*reference\.sha256/,
        description,
      );
    }
  } finally {
    writeFileSync(reference, original);
    rmSync(substitute);
  }

  const bytes = readFileSync(artifact);
  try {
    appendFileSync(artifact, "\n");
    assert.throws(
      () => verifyReference({ directory, attempt }),
      /Replay drift in checks\.jsonl/,
    );
  } finally {
    writeFileSync(artifact, bytes);
  }
  assert.equal(verifyReference({ directory, attempt }), 8);
}

function checkSourceInputRejections(root: string): void {
  const source = join(root, "substituted fixture");
  const directory = join(root, "staging destination");
  cpSync(fixture, source, { recursive: true });
  mkdirSync(directory);
  for (const name of [
    "challenge.py",
    "ordering_mutations.py",
    "pinned.sha256",
    "reference.sha256",
  ]) {
    const path = join(source, name);
    const original = readFileSync(path);
    writeFileSync(path, canary);
    assert.throws(
      () => stageFixture({ source, directory }),
      /Reviewed input drift/,
    );
    writeFileSync(path, original);
  }
  assert.ok(!existsSync(join(directory, "kit")));
  const path = join(source, "challenge.py");
  const saved = join(root, "original-helper");
  renameSync(path, saved);
  symlinkSync(saved, path);
  assert.throws(
    () => stageFixture({ source, directory }),
    /Expected a regular file/,
  );
  rmSync(path);

  linkSync(saved, path);
  assert.throws(
    () => stageFixture({ source, directory }),
    /Expected a regular file/,
  );
  rmSync(path);

  execFileSync("/usr/bin/mkfifo", [path]);
  assert.throws(
    () => stageFixture({ source, directory }),
    /Expected a regular file/,
  );
}

function checkStagedHelperRejections(replay: ReplayAttempt): void {
  for (const name of ["challenge.py", "ordering_mutations.py"] as const) {
    const path = join(replay.directory, name);
    const marker = path.replace(/\.py$/, ".ran");
    const original = readFileSync(path);
    try {
      writeFileSync(path, canary);
      assert.throws(
        () => runChallenge({ replay, name }),
        /Reviewed input drift/,
      );
      assert.ok(!existsSync(marker), `Substituted ${name} ran`);
    } finally {
      writeFileSync(path, original);
    }
  }
}

export {
  checkReferenceRejections,
  checkSourceInputRejections,
  checkStagedHelperRejections,
};

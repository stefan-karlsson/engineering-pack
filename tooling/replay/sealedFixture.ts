import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  closeSync,
  constants,
  cpSync,
  fstatSync,
  lstatSync,
  openSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";

interface StageFixtureInput {
  readonly source: string;
  readonly directory: string;
}

interface VerifyReferenceInput {
  readonly attempt: string;
  readonly directory: string;
}

const sourcePin =
  "62c533c7efe4bc9d4d517671bc2ba34632d79a863d81fe0c87512d96895e86cc";

const reviewedInputs = {
  "challenge.py":
    "013f68bbfc8c131c9a4503b296fb4df0ed2931030510d3a2290212163350a30c",
  "ordering_mutations.py":
    "a31dfef414d3f5e3d0c311bd3a882cb0bad00a9baf46f25013125727fa798e1b",
  "pinned.sha256":
    "ac1d4e5777ff75d3b4ae9ca5ed3f55116c962efa1d9f973a5a3f631d61f672d6",
  "reference.sha256":
    "af2bc2eda5217845984ab84db509b1fad2a69ef8254af0eecad2f6fdde60a993",
};

function stageFixture(input: StageFixtureInput): void {
  const { directory, source } = input;
  assert.ok(
    lstatSync(source).isDirectory(),
    "Expected a real fixture directory",
  );
  const kit = join(source, "kit");
  verifySource(kit);

  const files = Object.entries(reviewedInputs).map(([name, hash]) => ({
    name,
    bytes: readPinnedFile(join(source, name), hash),
  }));
  const stagedKit = join(directory, "kit");
  cpSync(kit, stagedKit, { recursive: true, force: false, errorOnExist: true });
  for (const { name, bytes } of files) {
    writeFileSync(join(directory, name), bytes, { flag: "wx", mode: 0o600 });
  }

  verifySource(stagedKit);
  verifyReviewedInputs(directory);
}

function verifySource(kit: string): void {
  assert.ok(lstatSync(kit).isDirectory(), "Expected a real kit directory");
  const files = readdirSync(kit, { recursive: true, withFileTypes: true })
    .flatMap((entry) => {
      const file = relative(kit, join(entry.parentPath, entry.name));
      if (entry.isDirectory()) {
        return [];
      }
      assert.ok(entry.isFile(), `Unexpected source entry ${file}`);
      return file === "sources.sha256" ? [] : [file];
    })
    .sort();
  const manifest = readPinnedFile(join(kit, "sources.sha256"), sourcePin);
  assert.equal(
    files
      .map((name) => `${digest(readRegularFile(join(kit, name)))}  ${name}\n`)
      .join(""),
    manifest.toString("utf8"),
    "Sealed source drift",
  );
}

function verifyReviewedInputs(directory: string): void {
  for (const [name, hash] of Object.entries(reviewedInputs)) {
    readPinnedFile(join(directory, name), hash);
  }
}

function verifyReference(input: VerifyReferenceInput): number {
  const { attempt, directory } = input;
  // The pin covers the complete audited list of names and digests.
  const reference = readPinnedFile(
    join(directory, "reference.sha256"),
    reviewedInputs["reference.sha256"],
  );
  const names = new Set<string>();
  for (const line of reference.toString("utf8").trimEnd().split("\n")) {
    const match = /^(?<hash>[0-9a-f]{64}) {2}(?<name>[a-z.-]+)$/.exec(line);
    const hash = match?.groups?.hash;
    const name = match?.groups?.name;
    assert.ok(hash && name, "Malformed reference digest");
    assert.ok(!names.has(name), `Repeated reference artifact ${name}`);
    assert.equal(
      digest(readRegularFile(join(attempt, name))),
      hash,
      `Replay drift in ${name}`,
    );
    names.add(name);
  }
  assert.equal(names.size, 8, "Expected eight audited reference artifacts");
  return names.size;
}

function readPinnedFile(file: string, hash: string): Buffer {
  const bytes = readRegularFile(file);
  assert.equal(digest(bytes), hash, `Reviewed input drift in ${file}`);
  return bytes;
}

function readRegularFile(file: string): Buffer {
  const entry = lstatSync(file);
  assert.ok(
    entry.isFile() && entry.nlink === 1,
    `Expected a regular file with one link at ${file}`,
  );
  const descriptor = openSync(
    file,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const opened = fstatSync(descriptor);
    assert.ok(
      opened.isFile() && opened.nlink === 1,
      `Expected a regular file with one link at ${file}`,
    );
    return readFileSync(descriptor);
  } finally {
    closeSync(descriptor);
  }
}

function digest(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export { stageFixture, verifyReference, verifyReviewedInputs, verifySource };

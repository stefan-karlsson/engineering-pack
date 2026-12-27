import assert from "node:assert/strict";
import { hash } from "node:crypto";
import {
  chmod,
  mkdir,
  readdir,
  readFile,
  rename,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { writePack } from "../files/writePack.ts";
import { assemblePack } from "../pack/assemblePack.ts";
import {
  apacheLicense,
  createSource,
  writeSkill,
} from "../testing/createSource.ts";
import { ownershipPath } from "./approvedAssets.ts";
import { distribute } from "./distribute.ts";

const skill = ".claude/skills/review-change/SKILL.md";
const codexSkill = ".agents/skills/review-change/SKILL.md";
const reference = ".agents/skills/review-change/references/example-reviews.md";
const settings = ".claude/settings.json";

test("each project keeps its approved build when the other is updated", async () => {
  await using source = await createSource();
  const first = await createFixture(source.outside);
  const second = await createProject(source.outside, "second");
  const latest = await createBuild(source.outside, "80.1.0");
  const other = await createBuild(source.outside, "90.0.0");
  const otherInput = {
    ...first,
    roots: { ...first.roots, project: second },
    ...other,
  };

  await distribute(first);
  await distribute(otherInput);
  const before = await readFile(join(second, ownershipPath));
  await distribute({ ...first, ...latest });

  const updated = await distribute({ ...first, ...latest, action: "verify" });
  const unchanged = await distribute({ ...otherInput, action: "verify" });
  assert.equal(updated.record.version, "80.1.0");
  assert.equal(unchanged.record.version, "90.0.0");
  assert.deepEqual(await readFile(join(second, ownershipPath)), before);
  assert.match(
    await readFile(join(first.roots.project, reference), "utf8"),
    /80\.1\.0/u,
  );
  assert.equal((await distribute({ ...first, ...latest })).changed, false);
  assert.deepEqual(await readdir(first.roots.home), []);
});

test("refuses a personal owner and requires explicit adoption of matching team files", async () => {
  await using source = await createSource();
  const fixture = await createFixture(source.outside);
  const { project, home } = fixture.roots;
  const personal = join(home, skill);
  const archive = join(home, "previous-review-skill.md");
  const unrelated = join(dirname(personal), "notes.md");
  const teamSkill = join(project, skill);
  const teamSettings = join(project, settings);
  const approved = await readFile(join(fixture.approved, "claude", skill));

  await mkdir(dirname(personal), { recursive: true });
  await mkdir(dirname(teamSkill), { recursive: true });
  await writeFile(personal, "A personal edit.\n");
  await writeFile(unrelated, "Personal notes.\n");
  await writeFile(teamSkill, approved);
  await writeFile(teamSettings, '{"includeCoAuthoredBy":false}\n');

  await assert.rejects(
    distribute({ ...fixture, adopt: true }),
    /competing owners/u,
  );
  await assert.rejects(readFile(join(project, ownershipPath)), {
    code: "ENOENT",
  });
  await assert.rejects(readFile(join(project, codexSkill)), { code: "ENOENT" });

  await rename(personal, archive);
  await assert.rejects(distribute(fixture), /Unowned file/u);
  await distribute({ ...fixture, adopt: true });

  assert.deepEqual(await readFile(teamSkill), approved);
  assert.equal(
    await readFile(teamSettings, "utf8"),
    '{"includeCoAuthoredBy":false}\n',
  );
  assert.equal(await readFile(archive, "utf8"), "A personal edit.\n");
  assert.equal(await readFile(unrelated, "utf8"), "Personal notes.\n");
  assert.equal(
    (await distribute({ ...fixture, action: "verify" })).changed,
    false,
  );
});

test("preserves edited team files and refuses both adoption and update over edits", async () => {
  await using source = await createSource();
  const fixture = await createFixture(source.outside);
  const edited = join(fixture.roots.project, skill);
  const edit = "Local improvements.\n";
  await mkdir(dirname(edited), { recursive: true });
  await writeFile(edited, edit);

  await assert.rejects(
    distribute({ ...fixture, adopt: true }),
    /Unowned file/u,
  );
  assert.equal(await readFile(edited, "utf8"), edit);

  const original = await readFile(join(fixture.approved, "claude", skill));
  await writeFile(edited, original);
  await distribute({ ...fixture, adopt: true });
  const next = await createBuild(source.outside, "80.1.0");
  const old = await readFile(join(fixture.roots.project, ownershipPath));
  await writeFile(edited, edit);

  await assert.rejects(
    distribute({ ...fixture, ...next }),
    /missing or edited/u,
  );
  await assert.rejects(
    distribute({ ...fixture, action: "verify" }),
    /missing or edited/u,
  );
  assert.equal(await readFile(edited, "utf8"), edit);
  assert.deepEqual(
    await readFile(join(fixture.roots.project, ownershipPath)),
    old,
  );
});

test("preserves restrictive permissions on replaced skill and record files", async () => {
  await using source = await createSource();
  const fixture = await createFixture(source.outside);
  const next = await createBuild(source.outside, "80.1.0");
  const project = fixture.roots.project;
  const installed = join(project, skill);
  const record = join(project, ownershipPath);
  await distribute(fixture);
  await chmod(installed, 0o600);
  await chmod(record, 0o640);

  await distribute({ ...fixture, ...next });

  assert.equal((await stat(installed)).mode & 0o777, 0o600);
  assert.equal((await stat(record)).mode & 0o777, 0o640);
  assert.equal(
    (await distribute({ ...fixture, ...next, action: "verify" })).record
      .version,
    "80.1.0",
  );
});

test("rejects a mixed interrupted update until the prior verified bytes are restored", async () => {
  await using source = await createSource();
  const fixture = await createFixture(source.outside);
  const next = await createBuild(source.outside, "80.1.0");
  await distribute(fixture);
  const installed = join(fixture.roots.project, codexSkill);
  const previous = await readFile(installed);
  await writeFile(
    installed,
    await readFile(join(next.approved, "codex", codexSkill)),
  );

  await assert.rejects(
    distribute({ ...fixture, action: "verify" }),
    /missing or edited/u,
  );
  await assert.rejects(
    distribute({ ...fixture, ...next }),
    /missing or edited/u,
  );
  await writeFile(installed, previous);
  await distribute({ ...fixture, ...next });
  assert.equal(
    (await distribute({ ...fixture, ...next, action: "verify" })).record
      .version,
    "80.1.0",
  );
});

test("rejects a wrong approval pin and a changed native file before writing", async () => {
  await using source = await createSource();
  const fixture = await createFixture(source.outside);
  await assert.rejects(
    distribute({ ...fixture, pin: "0".repeat(64) }),
    /approved digest/u,
  );

  await writeFile(
    join(fixture.approved, "codex", reference),
    "Substituted reference.\n",
  );

  await assert.rejects(distribute(fixture), /approved inventory/u);
  assert.deepEqual(await readdir(fixture.roots.project), []);
});

test("refuses a project distribution already owned by APM", async () => {
  await using source = await createSource();
  const fixture = await createFixture(source.outside);
  const { project } = fixture.roots;
  const lock = join(project, "apm.lock.yaml");
  const claimed = `lockfile_version: '4'
dependencies:
- repo_url: _local/package
  source: local
  local_path: ./package
  deployed_files: [.agents/skills/review-change]
deployments:
- {kind: project-relative, scope: project, target: codex, value: .agents/skills/review-change, owners: [./package], active_owner: ./package, content_hash: null}
`;

  await writeFile(lock, claimed);

  await assert.rejects(
    distribute({ ...fixture, adopt: true }),
    /APM already owns/u,
  );
  assert.equal(await readFile(lock, "utf8"), claimed);
  await assert.rejects(readFile(join(project, ownershipPath)), {
    code: "ENOENT",
  });
});

test("rejects an unsafe destination and a project reviewer role before writing", async () => {
  await using source = await createSource();
  const fixture = await createFixture(source.outside);
  const { project } = fixture.roots;
  const role = join(project, ".claude", "agents", "code-reviewer.md");
  await mkdir(dirname(role), { recursive: true });
  await writeFile(role, "A local role.\n");

  await assert.rejects(distribute(fixture), /competing owners/u);
  await rename(role, join(project, "previous-role.md"));
  await symlink(source.root, join(project, ".agents"), "dir");

  await assert.rejects(distribute(fixture), /Unsafe path/u);
  await assert.rejects(readFile(join(project, skill)), { code: "ENOENT" });
});

test("refuses an update from a different source before changing any managed bytes", async () => {
  await using source = await createSource();
  const fixture = await createFixture(source.outside);
  const foreign = await createBuild(
    source.outside,
    "81.0.0",
    "https://example.com/other",
  );

  await distribute(fixture);

  const project = fixture.roots.project;
  const before = await Promise.all(
    [skill, ownershipPath].map((path) => readFile(join(project, path))),
  );
  await assert.rejects(
    distribute({ ...fixture, ...foreign }),
    /different pack source/u,
  );
  const after = await Promise.all(
    [skill, ownershipPath].map((path) => readFile(join(project, path))),
  );

  assert.deepEqual(after, before);
});

async function createFixture(root: string) {
  const project = await createProject(root, "first");
  const home = await createProject(root, "home");
  return {
    ...(await createBuild(root, "80.0.0")),
    roots: {
      project,
      home,
      claudeHome: join(home, ".claude"),
      codexHome: join(home, ".codex"),
    },
    action: "apply" as const,
    adopt: false,
  };
}

async function createProject(root: string, name: string) {
  const path = join(root, name);
  await mkdir(path);
  return path;
}

async function createBuild(
  root: string,
  version: string,
  repository = "https://example.com/fixture",
) {
  const packageResult = assemblePack({
    name: "fixture-pack",
    version,
    repository,
    license: apacheLicense,
    notice: "Fixture notice.\n",
    skillFiles: [
      {
        path: "skills/review-change/SKILL.md",
        content: writeSkill(
          "review-change",
          `Version ${version}. Read [examples](references/example-reviews.md).`,
        ),
      },
      {
        path: "skills/review-change/references/example-reviews.md",
        content: `Example from ${version}.\n`,
      },
    ],
  });
  assert.equal(packageResult.kind, "assembled");
  const approved = join(root, version);
  await writePack(approved, packageResult.files);
  const pin = hash("sha256", await readFile(join(approved, "provenance.json")));
  return { approved, pin };
}

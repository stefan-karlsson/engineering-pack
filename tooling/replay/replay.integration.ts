import assert from "node:assert/strict";
import {
  appendFileSync,
  cpSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  checkReferenceRejections,
  checkSourceInputRejections,
  checkStagedHelperRejections,
} from "./fixtureControls.ts";
import { fixture, replay, runChallenge } from "./replayFixture.ts";
import { verifySource } from "./sealedFixture.ts";

test("sealed development grader replay", async (context): Promise<void> => {
  const root = mkdtempSync(join(tmpdir(), "review-replay-"));
  context.after((): void => rmSync(root, { recursive: true, force: true }));

  const source = join(fixture, "kit");
  const primary = replay(join(root, "first"));

  await context.test(
    "relocates with identical reference evidence",
    (): void => {
      const relocated = replay(join(root, "another location"));
      assert.equal(relocated.referenceCount, primary.referenceCount);
      context.diagnostic(
        `311 controls and ${relocated.referenceCount} verified reference digests per run`,
      );
    },
  );

  await context.test(
    "rejects source drift before running the fixture",
    (): void => {
      const kit = join(root, "altered");
      cpSync(source, kit, { recursive: true });
      const extra = join(kit, "extra");
      writeFileSync(extra, "unexpected");
      assert.throws((): void => verifySource(kit), /Sealed source drift/);
      rmSync(extra);
      appendFileSync(join(kit, "replay.sh"), "\n");
      assert.throws((): void => verifySource(kit), /Sealed source drift/);
    },
  );

  await context.test(
    "rejects incomplete or altered reference evidence",
    (): void => {
      checkReferenceRejections(primary);
    },
  );

  await context.test(
    "rejects altered, linked and special source inputs",
    (): void => {
      checkSourceInputRejections(root);
    },
  );

  await context.test(
    "rejects substituted staged helpers before execution",
    (): void => {
      checkStagedHelperRejections(primary);
    },
  );

  await context.test(
    "rejects targeted edits to rules, evidence and seals",
    (): void => {
      const challenges = runChallenge({
        replay: primary,
        name: "challenge.py",
      });

      assert.equal(
        challenges.split("\n").filter((line) => line.startsWith("PASS "))
          .length,
        85,
      );
      assert.ok(challenges.endsWith("COMPLETE\n"));

      const mutations = runChallenge({
        replay: primary,
        name: "ordering_mutations.py",
      });

      assert.match(mutations, /order: only J8\s+caught ordering-guard-D2/);
      assert.match(mutations, /order: only sorting\s+caught ordering-guard-J8/);
      assert.match(mutations, /^0 of 17 survive$/m);
      context.diagnostic(
        "85 audit assertions passed and 17 targeted mutations caught",
      );
    },
  );
});

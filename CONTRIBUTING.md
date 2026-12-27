# Contributing

You need Linux, Node 24 or 26, pnpm 11, Git, Python 3 and the .NET 10 SDK. [What the tests need](#what-the-tests-need) has the details. You do not need an AI account.

```sh
pnpm install --frozen-lockfile
pnpm check
```

The install downloads the development packages. After that, `pnpm check` works offline. It checks every skill first and stops there if one is broken, so the correction does not drown in test output. Then it checks the code's formatting and types and runs the tests. The practice package for blinded grading comes last. It does not write to the repository. Run `pnpm fix` to correct the code's formatting.

### What the tests need

These needs are for contributors only. A person who uses a skill does not have them.

- **Linux.** CI runs `pnpm check` on Ubuntu. macOS and WSL have not been tried. The tests do not run on Windows itself, because it has no `mkfifo` or `/bin/sh`.
- **Git.** The tests were run with Git 2.53. An older Git may lack options that they use.
- **POSIX tools.** A shell at `/bin/sh`, and `cat` and `mkfifo` on the path. Ubuntu has all three. Small shell scripts stand for hooks and filters that must never run, and named pipes stand for files that would make Git wait.
- **Python 3 and the .NET 10 SDK.** `pnpm check` runs the practice cases of the [blinded grading package](evaluation/blinded-review/README.md), and some of them are in Python and C#. The rehearsal tests also use Python 3.
- **A temporary folder** that allows links, named pipes, file permissions and running a script. If yours does not run scripts, set `TMPDIR` to one that does.

## Change a skill

Each skill is a folder in `skills/` with a `SKILL.md` file, in the [Agent Skills format](https://agentskills.io/specification). Edit it there. There is no second copy to update.

If you're writing your first portable skill, start with the [one-file example](#try-a-one-file-skill).

1. Decide what the agent does wrong today, and find a small diff that shows it.
2. Edit `SKILL.md`. Put material that only some reviews need in `references/`, and link to it from `SKILL.md`.
3. Run `pnpm check`.
4. Try the skill on your small diff in an agent you already use. Say in the pull request which agent, version and model you used and what happened. If you did not try it, say so. The automated checks cannot tell whether an agent follows the skill.

### Try a one-file skill

Use a disposable source copy and install the development packages as shown
[above](#contributing). The [example SKILL.md](tooling/examples/clarify-handoff/SKILL.md)
shows the whole skill. It needs three metadata fields and instructions for
turning a handoff note into a task, an owner and a next step.

From the root of your source copy, create a new folder that matches the
skill's `name`, then copy the file and check the pack. If the folder already
exists or can't be created, the block stops before copying.

```sh
mkdir skills/clarify-handoff &&
  cp tooling/examples/clarify-handoff/SKILL.md skills/clarify-handoff/SKILL.md &&
  node tooling/main.ts check
```

To resume with an existing draft, keep your file and run
`node tooling/main.ts check` on its own before building.

Look for `The pack is valid:` followed by the file count. Build and compare
the portable skill with your source. A successful `cmp` prints nothing.

```sh
pnpm build &&
  cmp skills/clarify-handoff/SKILL.md dist/skills/clarify-handoff/SKILL.md
```

In your editor, open `skills/clarify-handoff/SKILL.md`. Change
`name: clarify-handoff` to `name: clarify-handoffs`, save the file, and check
the pack.

```sh
node tooling/main.ts check
```

The check exits with status 1 and prints this correction.

```text
skills/clarify-handoff/SKILL.md: The name "clarify-handoffs" differs from the folder name. Rename one so they match.
```

Restore `name: clarify-handoff` in your editor and save the file.

A successful build includes the skills in `skills/` that passed validation,
including uncommitted skills. A failed build may leave the previous
`dist/` in place. Check for a successful build before using its output.

To adapt the example, pick a name for your practice, update the folder and
`name` together, and write your own description and instructions. After
restoring or adapting the file, run the check and build again.

```sh
node tooling/main.ts check && pnpm build
```

Find the built `SKILL.md` under `dist/skills/` in the folder named for your
skill. These steps check the file and its build output. Agent behavior needs
a separate trial.

## Change an example review

The code in the example diffs is also in `tooling/examples/feed/`, where the tests run it. `listFeedClips.before.ts` is the code before each change. The other three `listFeedClips` files are the code after the first, second and third change. The fourth example uses the second change again.

1. Edit the code in `tooling/examples/feed/`.
2. Make the diff in `example-reviews.md` the same change. `pnpm check` lets Git write the diff of the code and compares it with the example, including the file names and the line counts. When they differ, the test output shows the diff that Git wrote. The text of the Markdown file is only compared. It is never run or given to Git.
3. Update `exampleReviews.test.ts`, so it shows the behaviour that the review describes.
4. Check the line numbers and the reasoning in the review yourself. No test reads them.

In the third example, the reviewer cannot see `findPinnedClips`. The file with that name in `tooling/examples/feed/` is a stand-in. Each test tells it how to behave, to show which answers make the change right or wrong.

The examples ship with the skill, so an agent may have seen them. Do not use them to measure how well it reviews.

## Check a draft offline

Run this in a fresh disposable source copy with Node 24 or 26 and pnpm
11.29.0. Use a preloaded store and verification cache for this lockfile.
Set `PNPM_STORE` and `PNPM_CACHE` to those private directories. Use the local
pnpm executable or a preloaded Corepack cache.

```sh
export COREPACK_ENABLE_NETWORK=0
export pnpm_config_verify_deps_before_run=false
pnpm install --offline --frozen-lockfile --ignore-scripts \
  --store-dir="$PNPM_STORE" --cache-dir="$PNPM_CACHE"
pnpm check
pnpm build
```

Keep supply-chain verification enabled. A missing package or verification
record blocks the offline run. Repeat with the other Node version and compare
all files in both `dist/` folders byte for byte, including provenance.
These commands check the build. The recorded timing trials also required a
private harness with fresh homes and network isolation.
[Measurement outline](tooling/distribution/first-use.md#offline-measurement-outline)

## Reproduce the installed Stage A checks

Use the [Stage A guide](tooling/stage-a/README.md) to trace installation,
update, restart and removal in both clients with local scripted responses.
It lists the tested versions, the proof cases for stale committed evidence
and the gaps that keep independent review blocked.

## Prepare a committed review in the offline tooling

The Claude Code and Codex preparation paths take the same approved source
selection. Supply the agreed requirement text and identify its trusted source
and revision. For repository context, supply a list of the applicable
repository-relative paths and their roles, for example `AGENTS.md` as a
`standard` and `docs/feed.md` as a `contract`. Use an empty list only when
the approval identifies no required repository documents. Supply any known
mandatory conflicts with the sources and affected decision.

The preparation reads listed documents from the selected base commit. It
cites their revision, blob and content digest. An edit to a listed policy
appears in the change evidence and the base version remains the authority.
A missing or unreadable required document or a declared conflict stops
preparation. Record an unresolved conflict found during review as a question.
The packet excludes unlisted context and all local text. It lists local paths
when the caller supplied a safe observation.

### Select supporting files

When a consequence depends on code outside the changed files, add
`supporting` to the trusted `sourceSelection`. This example selects one caller and records one gap.

```json
{
  "requirements": { "source": "Approved feed requirements", "revision": "CF-17 v2" },
  "repository": [],
  "supporting": {
    "references": [
      {
        "path": "src/listFeed.mjs",
        "changedPath": "src/formatCode.mjs",
        "role": "caller",
        "reason": "The caller relies on the formatter's default."
      }
    ],
    "gaps": ["The feed integration test was outside the supplied selection."]
  }
}
```

Supply both arrays when `supporting` is present. Use at most 12 references
and 12 gaps, with one reference per supporting path. Each reference names
an unchanged path and a `changedPath` in the comparison. Both are exact
repository-relative paths with forward slashes and without empty segments,
`.`, `..` or Unicode control characters. Ordinary Unicode path names are valid.
The role is `caller`, `test` or `consumer`. Each reason and gap must contain
1 to 300 Unicode code points after trimming. A non-BMP character counts as
one code point.

Preparation reads the named regular files from the selected head commit.
It follows reference order and includes up to 24 KiB (24,576 bytes) of
UTF-8 supporting text in total. A file larger than the remaining budget,
including one larger than the full budget, is unavailable and leaves the
remaining budget for later references. Reports cite selected paths, roles,
reasons, revisions and digests, and list unavailable files and known gaps.

Omitting `supporting` yields `unselected`. Supplying empty `references`
and `gaps` yields `provided` with zero entries. Both describe the supplied
selection only. Preparation reads listed paths and does no discovery.
An unavailable file or declared gap keeps an otherwise clear report
inconclusive. A current blocker can still request changes.

Both clients also cap the entire serialized launch argument at 96 KiB
(98,304 bytes). This count includes JSON escaping, route wrapping and the
terminating byte. An oversized argument blocks delivery and reports the
measured size. Select a smaller committed range, shorten approved
requirements, or reduce the supporting selection. Record any resulting gaps
and prepare again.

The same check covers both paths in
[committedContext.test.ts](tooling/review/committedContext.test.ts). It
exercises an unchanged policy, a policy edit, missing and conflicting
authority, a moved base, and a historical range. The offline checks exercise
preparation and evidence handling. Independent review remains blocked.

## Replay the development grader

Run this from the Engineering Pack root with Node 24 or 26 and pnpm 11.29.0.
Put the local pnpm 11.29.0 executable on `PATH` ahead of any uncached Corepack
shim, or preload that version in Corepack's own cache. The Corepack cache is
separate from the pnpm store. If Corepack is missing this version, switch to
the local executable or restore a preloaded cache from a local copy before retrying.

For an offline run, use a pnpm store and cache that already contain the packages
and verification data for this lockfile.

```sh
COREPACK_ENABLE_NETWORK=0 pnpm install --offline --frozen-lockfile
COREPACK_ENABLE_NETWORK=0 pnpm_config_verify_deps_before_run=false pnpm --offline replay
```

If your store and cache are in other locations, pass `--store-dir` and
`--cache-dir` to the install command. An offline install fails if required data
is missing. `COREPACK_ENABLE_NETWORK=0` disables network access in Corepack.
pnpm can automatically install dependencies before running a script.
`pnpm_config_verify_deps_before_run=false` disables that step for replay.

The replay uses Linux with unprivileged user namespaces, Bubblewrap, strace,
Python 3 with SQLite, and GCC with static C libraries. It also uses the system
shell, timeout and prlimit. The transport is a small C program with scripted
responses for checking the trace. Bubblewrap runs it with a read-only packet,
a fresh filesystem view and a separate network namespace. The trace checks
expect the syscalls of that transport. Run replay from a Linux host or sandbox
that permits its Bubblewrap children to create user namespaces. Some outer
Bubblewrap sandboxes block nested user namespaces. On those systems, run the
offline pnpm command from the host and let the fixture isolate its children.

The test checks the sealed kit and the reviewed copies of the helper scripts,
source pin and reference digests. It runs the fixture in two fresh temporary
locations, verifies each receipt and checks all eight audited reference
artifacts by name and digest. It also runs targeted mutations in disposable copies.
Set `TMPDIR` to a directory that allows running binaries if your default
temporary directory does not. The test removes its temporary files when it
finishes.

The cases cover visibility, ordering, omissions and age boundaries. The grader
also checks whether a finding has the right location, whether it repeats a
finding, and whether a trace supports a claimed check. For example, a complete
trace that contains no database tests contradicts a claim that those tests ran.
The checks use synthetic annotations and development cases. See the [fixture
notes](tooling/replay/fixture/README.md) for what the replay verifies.

## Rules for a skill

When one of these is broken, `pnpm check` names the file and the correction:

- The folder has the same name as the `name` in `SKILL.md`, and no other skill uses that name. The folder holds one `SKILL.md`, at the top.
- `SKILL.md` starts with a line `---`. The metadata follows and ends at the next line `---`. The instructions come below it, and links are checked only there.
- The metadata has a `name`, a `description` and `license: Apache-2.0`. It may also have `compatibility` and `metadata`. The specification also has `allowed-tools`, which pre-approves tools. This pack rejects it, because permissions belong to the person who runs the agent.
- The metadata is plain YAML. Every field name is text. Tags, such as `!!str`, and aliases, such as `*name`, are rejected.
- Links to other files are Markdown links with a relative path. They stay inside the skill folder and point at a file that exists. Other links start with `https://`, `http://` or `mailto:`. A path written as plain text or code is not checked.
- A skill holds only Markdown files, in UTF-8 with LF line endings. Symbolic links are rejected.
- File and folder names use letters, digits, dots, hyphens and underscores. Two names cannot differ only in upper and lower case. Names that Windows reserves, such as `aux.md` and `com1.md`, are rejected.
- Nothing in a skill is called `dist` or `node_modules`. Git ignores those names, so nobody would review the content.

## Build the pack

```sh
pnpm build
```

This replaces the `dist/` folder with the files a user would receive. Each skill folder gets a copy of `LICENSE` and `NOTICE`, so it can be copied on its own. `dist/provenance.json` lists the source, the version and the SHA-256 digest of every other file. The same source always gives the same files.

The build writes the new files to a temporary folder whose name starts with `.dist-`, and then swaps them with `dist/`. An error before the swap leaves the previous `dist/` in place. After an error during the swap, the build tries to put the previous `dist/` back. Two cases need your help:

- **The build says that the new `dist` is complete, but a folder could not be removed.** Use the new `dist/`. Delete the folder that the message names.
- **The build was killed, or says that the previous output could not be put back.** `dist/` may be missing. The previous files are then in the folder `previous` inside the `.dist-` folder. Run `pnpm build` again, and then delete the `.dist-` folder.

The build takes every Markdown file it finds in a skill folder, also one that you have not committed. Build a release from a clean checkout.

## Change the tooling

- `tooling/pack/` holds the rules for a valid pack. Keep reading and writing files out of it. Biome blocks the most likely imports, and a reviewer checks the rest.
- `tooling/pack/Provenance.ts` describes `dist/provenance.json`. It is internal and can change in any version. Its test checks that Zod and the JSON Schema made from it accept and reject the same records. They check only the form of the repository address, so `readPackSource.ts` also parses it as a URL. Nothing checks that the address exists.
- `tooling/files/` reads the source and writes the result.
- `tooling/main.ts` is the command line.
- `tooling/selection/` picks the exact commits a review compares and checks whether they are still the right ones. The Claude Code proof uses it. The build leaves this contributor tooling out of the distributed files. [The selector guide](tooling/selection/README.md) has the rules and limits. When you change it, also run its acceptance tests. They make invented commits in temporary repositories, so you have to allow that for the one command:

  ```sh
  ALLOW_FIXTURE_COMMITS=yes pnpm acceptance
  ```

Add a test beside the code when you add a rule: one case that passes and one that fails. Use `createSource` in `tooling/testing/` when a test needs files. It writes a small source in a new temporary folder. A test never copies or changes the checkout.

The [Claude Code proof](tooling/claude/README.md) describes the generated files, how to replay the offline cases and what the results establish.

## Send the change

Explain in the pull request what changes for the person who uses the skill. New material must be yours to license under Apache-2.0, or be listed in [PROVENANCE.md](PROVENANCE.md) with its origin and licence. Every change gets an independent review. A human maintainer approves every release.

# Contributing

You need Linux, Node 24 or 26, pnpm 11 and Git. [What the tests need](#what-the-tests-need) has the details. You do not need an AI account.

```sh
pnpm install --frozen-lockfile
pnpm check
```

The install downloads the development packages. After that, `pnpm check` works offline. It checks every skill first and stops there if one is broken, so the correction does not drown in test output. Then it checks the code's formatting and types and runs the tests. It does not write to the repository. Run `pnpm fix` to correct the code's formatting.

### What the tests need

These needs are for contributors only. A person who uses a skill does not have them.

- **Linux.** CI runs `pnpm check` on Ubuntu. macOS and WSL have not been tried. The tests do not run on Windows itself, because it has no `mkfifo` or `/bin/sh`.
- **Git.** The tests were run with Git 2.53. An older Git may lack options that they use.
- **POSIX tools.** A shell at `/bin/sh`, and `cat` and `mkfifo` on the path. Ubuntu has all three. Small shell scripts stand for hooks and filters that must never run, and named pipes stand for files that would make Git wait.
- **A temporary folder** that allows links, named pipes, file permissions and running a script. If yours does not run scripts, set `TMPDIR` to one that does.

## Change a skill

Each skill is a folder in `skills/` with a `SKILL.md` file, in the [Agent Skills format](https://agentskills.io/specification). Edit it there. There is no second copy to update.

1. Decide what the agent does wrong today, and find a small diff that shows it.
2. Edit `SKILL.md`. Put material that only some reviews need in `references/`, and link to it from `SKILL.md`.
3. Run `pnpm check`.
4. Try the skill on your small diff in an agent you already use. Say in the pull request which agent, version and model you used and what happened. If you did not try it, say so. The automated checks cannot tell whether an agent follows the skill.

## Change an example review

The code in the example diffs is also in `tooling/examples/feed/`, where the tests run it. `listFeedClips.before.ts` is the code before each change. The other three `listFeedClips` files are the code after the first, second and third change. The fourth example uses the second change again.

1. Edit the code in `tooling/examples/feed/`.
2. Make the diff in `example-reviews.md` the same change. `pnpm check` lets Git write the diff of the code and compares it with the example, including the file names and the line counts. When they differ, the test output shows the diff that Git wrote. The text of the Markdown file is only compared. It is never run or given to Git.
3. Update `exampleReviews.test.ts`, so it shows the behaviour that the review describes.
4. Check the line numbers and the reasoning in the review yourself. No test reads them.

In the third example, the reviewer cannot see `findPinnedClips`. The file with that name in `tooling/examples/feed/` is a stand-in. Each test tells it how to behave, to show which answers make the change right or wrong.

The examples ship with the skill, so an agent may have seen them. Do not use them to measure how well it reviews.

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
- `tooling/selection/` picks the exact commits a review compares, and checks later whether they are still the right ones. No skill uses it yet, and the build leaves it out. [Its README](tooling/selection/README.md) has the rules and the limits. When you change it, also run its acceptance tests. They make invented commits in temporary repositories, so you have to allow that for the one command:

  ```sh
  ALLOW_FIXTURE_COMMITS=yes pnpm acceptance
  ```

Add a test beside the code when you add a rule: one case that passes and one that fails. Use `createSource` in `tooling/testing/` when a test needs files. It writes a small source in a new temporary folder. A test never copies or changes the checkout.

## Send the change

Explain in the pull request what changes for the person who uses the skill. New material must be yours to license under Apache-2.0, or be listed in [PROVENANCE.md](PROVENANCE.md) with its origin and licence. Every change gets an independent review. A human maintainer approves every release.

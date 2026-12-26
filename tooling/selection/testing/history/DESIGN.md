# The invented history

The tests need a small history with branches, merges and a shallow cut. This one is invented for this project. It holds no real person, repository or commit, needs no network and is always the same.

## What it is

`clipFeed.ts` holds everything as plain data:

- the bytes and mode of every file, with a link, a script that becomes runnable, a deleted file, an odd file name and a submodule that is added, moved and removed
- the parents of 17 commits, drawn at the top of the file
- one fixed time per commit, one minute apart, in UTC
- made-up commits for the submodule, which belong to a repository that does not exist
- one invented person, Robin Example, at `example.invalid`, a domain reserved for examples

`computeObjects.ts` turns the data into Git objects without Git. `expectedIds.ts` pins the id of every commit, for SHA-1 and SHA-256. A change to the data fails the tests until the ids are updated on purpose.

## Without commits

`pnpm test` stores no commit.

| Checked in `pnpm test`                                                     | How                                                                                 |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| The ids of all files, folders and commits, and the form of each commit     | Git works them out with `git hash-object`, which stores nothing without `-w`        |
| Comparing files, reading names, refs and settings, leaving files unchanged | Git reads a disposable repository where a tag object stands for each commit         |
| Following parents and finding common ancestors                             | **Simulated** by `simulateCommits.ts`, because Git finds no parents in a tag object |

Some scenarios add commits of their own, for names and content that are not text and for a submodule that takes the place of a file. `addCommit` in `createHistory.ts` makes them, or their stand-ins.

The simulation does not ask Git what a full id means, because Git gives the same id back.

## With real commits

`ALLOW_FIXTURE_COMMITS=yes pnpm acceptance` runs the same scenarios with real commits. It also compares the simulation with Git for every pair of commits, with a full history and three shallow cuts. An answer counts only when Git ended by itself with the exit code that fits: 0 for a result, 1 for nothing found. A stopped or failed command fails the comparison. Without the setting it fails with "Missing evidence" for both object formats. It never skips.

The permission covers these tests only. The commits are made in a private temporary folder for each test, without a remote, hooks from outside or the user's settings. The folder is removed when the test ends, fails or is stopped with Ctrl+C. Only a forced kill of the test process can leave it behind, as `change-selection-` and six characters in the temporary folder. No history file is stored or shared.

# Change selection

Picks the exact committed change that a review reads, and checks later whether it is still the same change. It never looks at uncommitted work.

This is contributor tooling. No skill or agent uses it yet, and it is not part of `dist/`. It is the base for [issue 3](https://github.com/stefan-karlsson/engineering-pack/issues/3). See [What is missing](#what-is-missing).

## Use it

Import from `index.ts` only.

```ts
const repository = createGitRepository("/path/to/clone");
const outcome = await selectChange({
  request: { kind: "branch", isLimitedToCommits: true },
  repository,
});
showDeveloper(describeOutcome(outcome));

if (outcome.kind === "clarification") {
  // Wait for the answer, then select again with a clearer request.
  return;
}

const review = await reviewChange(outcome);

// Check again just before the result is shown.
const freshness = await checkFreshness({ change: outcome, repository });
showDeveloper(describeFreshness(freshness));

if (freshness.kind === "current") {
  showDeveloper(review);
}
```

`showDeveloper` and `reviewChange` stand for the caller's own code.

A selected change lists each changed path with what was there before and after. There are two kinds:

| Kind | What it names | How to review it |
| --- | --- | --- |
| `file` | A blob in this repository, with its mode | Read it with the command below, never from the checkout. For mode `120000`, a link, the content is the path it points to. |
| `submodule` | A commit in another repository | Report what was there before and after. Say that its files were not reviewed. Do not read or fetch it. |

```sh
git --no-replace-objects --no-lazy-fetch cat-file blob <blobId>
```

Read the output as bytes, because a file need not hold text. Keep both options. Without the first, Git can return other content that somebody put in its place locally. Without the second, it can download a missing file. Run it in the folder you gave to `createGitRepository`, without inherited `GIT_` variables such as `GIT_DIR`.

One path can change from one kind to the other. `describeOutcome` then names both sides, such as a regular file before and a submodule commit after. It says "nothing" only when the path was added or deleted. When a submodule replaces a folder or becomes one, it says "a folder", and the files in it are listed on their own.

There is no patch text on purpose. An uncommitted `.gitattributes` file can make `git diff` hide the lines of a patch.

## Rules

**Explicit range** (`{ kind: "range", base, head }`)

- The two commits are compared exactly as written, whatever is checked out.
- When the base is not an ancestor of the head, the range is kept and a note says so. In a shallow clone the note can say that the relation is unknown.

**Branch** (`{ kind: "branch", head?, target? }`)

- The head is the named branch, or the one checked out. Both ends must be branches. For a tag, a commit or `main~1`, give an explicit range.
- The base is the common ancestor of the target and the head. A shallow clone cannot prove it, unless one of the two branches already holds the other. Fetch the full history or give a range. A history that becomes full or shallow during the search is a question too.
- A named target wins. Otherwise the evidence is the default branch of each remote and the branch that the head is set to merge from. The pushed copy of the head does not count. The target is known only when this clearly leaves one branch. Several merge settings, or one that leads to no branch, are a question.

**Local work**

- It is never part of a comparison. The result says that all local edits are left out, and that nobody looked.
- A request for the checked-out branch can mean uncommitted work too, so it is a question, until the request says `isLimitedToCommits: true`.
- A caller with a safe way to look can pass what it saw as `observedLocalWork`. Nothing seen answers the question. Paths are shown and asked about. The request is read and copied once at the start, so the question and the result use the same observation.

**Names**

- A name can be a branch, a remote branch, a tag, `HEAD`, or a full or short commit id, with steps back such as `main~2`.
- A name with several meanings is a question. A full ref name such as `refs/heads/main`, or a full commit id, settles it.
- Names that Git moves on its own, such as `FETCH_HEAD`, are refused, also when a branch has the same name. Other refs, such as `refs/stash`, are unknown, also when `HEAD` points to one.

**Names that are not text**

- Git stores the names of files and branches as bytes. A name that is not valid UTF-8 stops the selection with an error that shows its bytes, such as `"name-\x80"`. Showing it as text would make different names look the same.
- One such file name in a comparison is enough to stop it. So is such a name on the checked-out branch, a default branch or a merge setting, when the request uses it. Other branches do not get in the way.
- Every name that is valid UTF-8 is kept exactly. A branch can have any name that Git accepts, line separators included. This says nothing about what is in a file.

**Nothing to review.** The same commit on both sides is a question. Two different commits with the same files are selected, with a note that no file changed.

**Checking again**

| Written as | Kept as | Out of date when |
| --- | --- | --- |
| Commit id, tag | Pinned to the commit | Never |
| Branch, remote branch, `HEAD` on a branch | The branch and its tip | The branch moves or is gone, even if `main~2` still gives the same commit |
| Detached `HEAD` | `HEAD` and its commit | `HEAD` points to another commit |

The names are also looked up again as they were written, and an inferred target is worked out again. A new second meaning, another target, or a target that moved makes the change out of date, even when the base stays the same.

**Current means current when it was checked.** Nothing is locked, so a branch that moves after its last reading shows in the next check only. Check as late as you can, and show both commit ids with the review.

## How it stays read-only

- No Git command that lists or compares the checkout is used, and Git cannot see the index.
- File monitors, hooks, downloads of missing objects, grafts, replaced objects, trace files and prompts are off. Inherited variables such as `GIT_DIR` are dropped.
- Each Git command has 30 seconds and 64 MB of output. After that it is killed, and the selection fails with an error. A command that was killed or failed never counts as "nothing found". Set `timeLimit` to a whole number of milliseconds from 1 to 600000 to change the time.

## Where things are

- The files in this folder hold the rules. They do no I/O, and Biome checks their imports.
- `git/` reads a real repository.
- `testing/` holds [an invented history](testing/history/DESIGN.md) and the scenarios that run on it.
- `acceptance/` runs the same scenarios with real commits.

## Tests

`pnpm check` runs everything except the acceptance tests. It makes no commits. A tag object stands for each commit, and following parents, shallow cuts and common ancestors are simulated.

Only the acceptance tests prove those three with real commits:

```sh
ALLOW_FIXTURE_COMMITS=yes pnpm acceptance
```

They make invented commits in private temporary repositories and remove them again. Set the variable for that one command only. Without it, the command fails and says which evidence is missing. Run it when you change something in this folder. CI does not run it.

The tests run on Linux and need a few POSIX tools. [The contributor guide](../../CONTRIBUTING.md#what-the-tests-need) lists them.

## What is missing

- **A caller.** Nothing connects this to the `review-change` skill or to an agent. A caller must also turn the selected files into something the skill can read.
- **A way to run it for users.** The skill is only text and needs nothing installed. This code needs Node and Git, and how a user without Node gets it is not decided.
- **A stored form.** A selected change is a value in memory. It does not name its repository.

Known limits:

- Remote branches are read as last fetched. It never fetches.
- It was tested with Git 2.53 only. An old Git may not know the setting that stops downloads.
- The time limit stops the Git process itself. If `git` on the path is a script, a process it started can live on.
- A selection or a check is not atomic. It can miss a move and a move back between two readings, and a history that is cut and completed again during one search.
- Reflog positions such as `main@{1}` and `@{upstream}` are refused.
- A change with a file name that is not UTF-8 cannot be selected.

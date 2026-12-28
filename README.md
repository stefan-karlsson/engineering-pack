# Engineering Pack

Engineering Pack is a set of written engineering practices for AI coding agents. It starts with one skill, `review-change`, for reviewing a code change against the requirements you agreed on.

**Status: draft.** There is no published release. The installed skill can
review a supplied diff, and Claude Code on Linux can collect a small committed
comparison for manual review. Independent review remains blocked in both clients.

## What the skill asks for

You supply the change and the requirements it should meet. The skill asks the agent for a report that starts with one of three verdicts: **Changes requested**, **Inconclusive** or **No blocking findings**. Below the verdict come:

- **Defects:** what the change does wrong, with the location, the consequence and a correction.
- **Omissions:** what was required and is missing.
- **Questions:** what the agent could not decide, and why the answer matters.
- **Suggestions:** optional improvements.
- **Coverage:** what was read, what is known about each check, and what the review could not see.

A verdict never approves a merge or a deployment. The [example reviews](skills/review-change/references/example-reviews.md) show each verdict.

## Try the installed skill

Start with a signed-in Claude Code or Codex CLI session. Pick your route
before changing the project.

- **Teammate.** Check your worktree and skill sources, then pull the exact
  approved team revision. Match its ownership record and files to the team
  approval. You need Git or an equivalent way to obtain that revision.
  [Before you pull](tooling/distribution/first-use.md#check-a-team-checkout)
- **Personal trial.** Get the reviewed build and its pin from the maintainer.
  Check ownership and the destination before copying the verified skill into
  a disposable project. [Before you copy](tooling/distribution/first-use.md#prepare-a-personal-copy)
- **Maintainer.** Prepare the tooling, check the project, then apply, verify
  and inspect the native files before invoking the skill or committing them.
  [Distribution steps](tooling/distribution/README.md#install-or-update-the-draft)

Open a fresh session at the project root. Approve folder trust only if you
trust the project. Find `review-change` and confirm its source before use.
[Client checks and fallback](tooling/distribution/first-use.md#check-what-the-client-loads)

Before submitting, check the session's effective permissions and which
configured services may receive **both** the diff and the requirements.
Approve prompts only within those permissions and data-sharing rules. If the
session's permissions are unclear, stop before invoking. Use the
[paste-ready invented example](tooling/distribution/first-use.md#first-review-example)
if you are unsure about sharing real material.

For a committed comparison in Claude Code on Linux, type `/review-change` in
the prompt, then enter the base, head and agreed requirement. Two Bash calls verify the bundled reader and read
the selected commits with Git. The skill reports in the same conversation.
[Review two commits](tooling/distribution/first-use.md#review-two-commits-in-claude-code)

For a supplied diff, ask for a review against the agreed requirements and include the diff. To
request the skill by name, start with `/review-change` in Claude Code or
`$review-change` in Codex CLI. If you only need a summary, ask for a
description of what changed. The [first-use example](tooling/distribution/first-use.md#first-review-example)
uses the same diff for both requests.

The manual skill inherits the session's permissions. The committed review
reports the two resolved commit IDs and whether the last evidence reading
matched. Its tool use and verdict depend on the session following the skill.

The work that remains is listed in [issue 1](https://github.com/stefan-karlsson/engineering-pack/issues/1).

## Contribute

[CONTRIBUTING.md](CONTRIBUTING.md) explains how to change and test a skill.
The [Stage A guide](tooling/stage-a/README.md) lists the tested configurations
and explains how to repeat the offline installed checks.

## Licence

[Apache-2.0](LICENSE). [PROVENANCE.md](PROVENANCE.md) lists where the material comes from.

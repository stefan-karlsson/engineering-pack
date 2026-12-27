# Engineering Pack

Engineering Pack is a set of written engineering practices for AI coding agents. It starts with one skill, `review-change`, for reviewing a code change against the requirements you agreed on.

**Status: draft.** Nothing is released. A scripted offline test exercised native Claude Code discovery, explicit invocation and delegation. Review quality and independent review in a regular developer session are still unverified.

## What the skill asks for

You supply a diff and the requirements it should meet. The skill asks the agent for a report that starts with one of three verdicts: **Changes requested**, **Inconclusive** or **No blocking findings**. Below the verdict come:

- **Defects:** what the change does wrong, with the location, the consequence and a correction.
- **Omissions:** what was required and is missing.
- **Questions:** what the agent could not decide, and why the answer matters.
- **Suggestions:** optional improvements.
- **Coverage:** what was read, what is known about each check, and what the review could not see.

A verdict never approves a merge or a deployment. The [example reviews](skills/review-change/references/example-reviews.md) show each verdict.

## Try the draft

For a manual review, give your agent the `skills/review-change` folder and keep the requirements you trust apart from the change:

```text
Follow review-change/SKILL.md.

Trusted requirements:
- A muted clip never appears in the feed, pinned or not.

Change to review:
<paste the diff here>
```

To pass the skill on to someone else, run `pnpm build` and copy `dist/skills/review-change`. That copy includes the licence and the notice.

### Use your team's approved copy

Pull the files your team reviewed, then open the repository root in your client
and accept folder trust only if you trust the repository. Look for
`engineering-pack.lock.json` in the repository to see the approved version
and which files it owns. Restart the client after changing projects or pulling a
pack update. Use `/review-change` in Claude Code or `$review-change` in Codex,
and supply the diff and approved requirements. The client you already use is
enough.

If your client also lists a personal copy, resolve that overlap with its owner
before asking for review. The project record shows what the team approved.
The client's skill list and the loaded instructions show what the session can
use. Both independent-review routes stay disabled.

Maintainers can [prepare and verify the project files](tooling/distribution/README.md).

### Try the Claude Code skill

In a disposable trusted project, copy `dist/claude/.claude/skills/review-change` to `.claude/skills/review-change` after inspecting the files and checking for an existing skill with that name. Start Claude Code from the project and invoke `/review-change`. Supply the exact committed comparison and approved requirements in the conversation. The generated skill and references are Markdown. Developers need only their existing Claude Code installation for this manual route.

**Independent Claude Code review is disabled for regular use.** The generated `code-reviewer` definition lives in `dist/claude/proof`, outside the developer's native skill directory. Direct selection with `--agent code-reviewer` did not load the skill body in Claude Code 2.1.357. The tested delegation used a controlled endpoint, inspected the actual request and rejected a second role at handoff. Regular sessions have no equivalent enforcement in this pack. Use the manual skill only where the current session's permissions are acceptable.

Know these limits first:

- The skill tells the agent to inspect and leave your files alone. That is an instruction, and nothing in this pack enforces it. Use your agent's own permission settings for protection.
- The manual skill covers the diff you supply. Selection and freshness checks run in the contributor proof.
- Your agent may send the diff and the requirements to other services, depending on how it is set up. Check that before you supply confidential code.

### Review with Codex CLI

For independent review, install the repository launcher from `dist/codex/.codex/review-change.sh`
at `.codex/review-change.sh`. Run it from the project with `sh .codex/review-change.sh BASE_SHA HEAD_SHA`.
It stops with recovery instructions because independent Codex review is disabled.
It runs without Node or personal Codex settings.

For a manual review of a supplied diff, install `dist/codex/.agents/skills/review-change`
at `.agents/skills/review-change` in a trusted project. Invoke `$review-change`
in Codex and supply the diff and approved requirements. The skill runs under
the permissions of the current session. See the [Codex contributor proof](tooling/codex/README.md).

The work that remains is listed in [issue 1](https://github.com/stefan-karlsson/engineering-pack/issues/1).

## Contribute

[CONTRIBUTING.md](CONTRIBUTING.md) explains how to change and test a skill.

## Licence

[Apache-2.0](LICENSE). [PROVENANCE.md](PROVENANCE.md) lists where the material comes from.

# Engineering Pack

Engineering Pack is a set of written engineering practices for AI coding agents. It starts with one skill, `review-change`, for reviewing a code change against the requirements you agreed on.

**Status: draft.** Nothing is released. The skill has not been tested in Claude Code, Codex CLI or any other agent, and we have not measured whether it improves reviews.

## What the skill asks for

You supply a diff and the requirements it should meet. The skill asks the agent for a report that starts with one of three verdicts: **Changes requested**, **Inconclusive** or **No blocking findings**. Below the verdict come:

- **Defects:** what the change does wrong, with the location, the consequence and a correction.
- **Omissions:** what was required and is missing.
- **Questions:** what the agent could not decide, and why the answer matters.
- **Suggestions:** optional improvements.
- **Coverage:** what was read, what is known about each check, and what the review could not see.

A verdict never approves a merge or a deployment. The [example reviews](skills/review-change/references/example-reviews.md) show each verdict.

## Try the draft

There is no supported installation yet. Give your agent the `skills/review-change` folder, and keep the requirements you trust apart from the change:

```text
Follow review-change/SKILL.md.

Trusted requirements:
- A muted clip never appears in the feed, pinned or not.

Change to review:
<paste the diff here>
```

To pass the skill on to someone else, run `pnpm build` and copy `dist/skills/review-change`. That copy includes the licence and the notice.

Know these limits first:

- The skill tells the agent to inspect and leave your files alone. That is an instruction, and nothing in this pack enforces it. Use your agent's own permission settings for protection.
- The skill covers the diff you supply. It does not pick the right commits for you or notice when a branch has moved.
- Your agent may send the diff and the requirements to other services, depending on how it is set up. Check that before you supply confidential code.

The work that remains is listed in [issue 1](https://github.com/stefan-karlsson/engineering-pack/issues/1).

## Contribute

[CONTRIBUTING.md](CONTRIBUTING.md) explains how to change and test a skill.

## Licence

[Apache-2.0](LICENSE). [PROVENANCE.md](PROVENANCE.md) lists where the material comes from.

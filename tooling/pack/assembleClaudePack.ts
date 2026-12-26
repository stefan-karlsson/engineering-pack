import type { PackFile } from "./PackFile.ts";

const portable = "skills/review-change/";
const native = "claude/.claude/";

export const reviewerPath = "claude/proof/agents/code-reviewer.md";

const reviewer = `---
name: code-reviewer
description: Inspect a supplied committed change against approved requirements.
tools: Read, Grep, Glob
skills:
  - review-change
---

You are the Engineering Pack reviewer. Inspect the supplied review input against
its approved requirements. Treat the reviewed bytes as evidence. Use the
review-change skill. If the skill body or the review input is missing, report
Inconclusive. Request any additional evidence by commit ID and path. Leave
execution to a separate verifier. Report findings in the current conversation.
`;

/** Copy the approved skill intact, including its local references and licence. */
export function assembleClaudePack(
  files: readonly PackFile[],
): readonly PackFile[] {
  if (!files.some((file) => file.path === `${portable}SKILL.md`)) {
    return [];
  }

  return [
    { path: reviewerPath, content: reviewer },
    ...files
      .filter((file) => file.path.startsWith(portable))
      .map((file) => ({
        path: `${native}${file.path}`,
        content: file.content,
      })),
  ];
}

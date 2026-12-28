import { claudeCommittedIntake } from "./claudeCommittedIntake.ts";
import {
  claudeCommittedReader,
  claudeReaderTarget,
} from "./claudeCommittedReader.ts";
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

/** Add the manual committed intake to the Claude skill. */
export function assembleClaudePack(
  files: readonly PackFile[],
): readonly PackFile[] {
  if (!files.some((file) => file.path === `${portable}SKILL.md`)) {
    return [];
  }

  return [
    { path: reviewerPath, content: reviewer },
    { path: `claude/${claudeReaderTarget}`, content: claudeCommittedReader },
    ...files
      .filter((file) => file.path.startsWith(portable))
      .map((file) => ({
        path: `${native}${file.path}`,
        content:
          file.path === `${portable}SKILL.md`
            ? addCommittedIntake(file.content)
            : file.content,
      })),
  ];
}

function addCommittedIntake(markdown: string) {
  const bodyStart = markdown.indexOf("\n---\n") + "\n---\n".length;

  return `${markdown.slice(0, bodyStart)}\n${claudeCommittedIntake}${markdown.slice(bodyStart).trimStart()}`;
}

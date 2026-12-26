import type { Freshness, StaleReason } from "./checkFreshness.ts";
import type {
  ChangedFile,
  CommittedEntry,
  LocalWork,
  ResolvedRevision,
} from "./Repository.ts";
import type {
  BaseRelation,
  Clarification,
  ExcludedLocalWork,
  SelectedChange,
  SelectedRevision,
  SelectionOutcome,
} from "./SelectionOutcome.ts";

/** What a developer calls a file, by its mode in Git. */
const fileKinds = new Map([
  ["100644", "regular file"],
  ["100755", "executable file"],
  ["120000", "symbolic link"],
]);

const relationNotes = {
  ancestor: undefined,
  descendant:
    "Note: the base is newer than the head, so the comparison runs backwards.",
  diverged:
    "Note: the base has commits the head lacks. They show up as if the head removed them.",
  unrelated: "Note: the base and the head share no history.",
  unknown:
    "Note: old commits were missing at some point during the check, so it cannot show how the base relates to the head. The comparison may also show work that only the base has.",
} satisfies Record<BaseRelation, string | undefined>;

/** Says in plain text which revisions a review reads, or what to ask. */
export function describeOutcome(outcome: SelectionOutcome): string {
  return outcome.kind === "selected"
    ? describeChange(outcome)
    : describeClarification(outcome);
}

/** Says in plain text whether a selected change can still be used, and why. */
export function describeFreshness(freshness: Freshness): string {
  return freshness.kind === "current"
    ? "The selected change was current when it was checked. A later move does not show here."
    : [
        "The selected change is out of date. Select it again before using a review of it.",
        ...freshness.reasons.map(describeStaleReason),
      ].join("\n");
}

function describeChange(change: SelectedChange): string {
  const { comparison, revisions, changedFiles, excludedLocalWork } = change;
  const lines = [
    `Base: ${comparison.base}`,
    `Head: ${comparison.head}`,
    ...revisions.map(describeRevision),
    change.baseSource === "inferred-target"
      ? "The target was worked out from the repository settings, not named."
      : undefined,
    `Changed files: ${changedFiles.length}`,
    changedFiles.length === 0
      ? "Note: the two commits hold the same files, so there is no file change to review."
      : undefined,
    ...changedFiles.flatMap((file) => describeSubmodule(file, changedFiles)),
    relationNotes[change.baseRelation],
    ...describeLocalWork(excludedLocalWork),
  ];

  return lines.filter((line) => line !== undefined).join("\n");
}

function describeRevision(revision: SelectedRevision): string {
  const { role, written, resolved } = revision;
  if (resolved.kind === "pinned") {
    return `The ${role} ${quote(written)} is pinned to ${resolved.commitId}.`;
  }

  const { ref, tip, steps } = resolved;
  const place =
    steps === "" ? `now at ${tip}` : `now at ${tip}, and ${steps} from there`;

  return `The ${role} ${quote(written)} follows ${quote(ref)}, ${place}.`;
}

/** Reports both sides of a path that is or was a submodule. */
function describeSubmodule(
  file: ChangedFile,
  changedFiles: readonly ChangedFile[],
): readonly string[] {
  const { path, before, after } = file;
  if (before?.kind !== "submodule" && after?.kind !== "submodule") {
    return [];
  }

  // Git lists the files of a folder that took this path, but not the folder.
  const inside = changedFiles.filter((each) =>
    each.path.startsWith(`${path}/`),
  );
  const [from, to] = (["before", "after"] as const).map((side) =>
    file[side] === undefined && inside.some((each) => each[side] !== undefined)
      ? "a folder"
      : describeEntry(file[side]),
  );

  return [
    `Submodule ${quote(path)}: ${from} before, ${to} after. The files of a submodule are in another repository, so they are not part of this comparison.`,
  ];
}

function describeEntry(entry: CommittedEntry | undefined): string {
  if (entry === undefined) {
    return "nothing";
  }

  return entry.kind === "submodule"
    ? `submodule commit ${entry.commitId}`
    : `${fileKinds.get(entry.mode) ?? `file with mode ${entry.mode}`} ${entry.blobId}`;
}

function describeLocalWork(excluded: ExcludedLocalWork): readonly string[] {
  if (excluded.kind === "not-inspected") {
    return [
      "All local edits are left out. They were not inspected, so there may be some.",
    ];
  }

  const paths = listPaths("Left out", excluded.localWork);

  return paths.length > 0
    ? paths
    : ["All local edits are left out. The caller saw none."];
}

function listPaths(label: string, localWork: LocalWork): readonly string[] {
  const groups = [
    ["staged", localWork.staged],
    ["unstaged", localWork.unstaged],
    ["untracked", localWork.untracked],
  ] as const;

  return groups
    .filter(([, paths]) => paths.length > 0)
    .map(([state, paths]) => `${label}, ${state}: ${quoteAll(paths)}`);
}

function describeStaleReason(reason: StaleReason): string {
  switch (reason.kind) {
    case "moved":
      return reason.to === undefined
        ? `The ${reason.role} ${quote(reason.ref)} is gone. It was at ${reason.from}.`
        : `The ${reason.role} ${quote(reason.ref)} moved from ${reason.from} to ${reason.to}.`;
    case "selects-another-change":
      return `The same request now compares ${reason.comparison.base} with ${reason.comparison.head}, or follows other branches.`;
    case "needs-an-answer":
      return `The same request now needs an answer. ${describeClarification(reason.question)}`;
    default:
      return reason satisfies never;
  }
}

function describeClarification(clarification: Clarification): string {
  switch (clarification.reason) {
    case "unreadable-revision":
      return `${quote(clarification.written)} is not one plain revision. Name a branch, a tag or a commit.`;
    case "reserved-name":
      return `${quote(clarification.written)} is a name that Git moves on its own. Give a commit id, or the full name of a branch or tag.`;
    case "unknown-revision":
      return `${quote(clarification.written)} is not a branch, a tag or a commit id in this repository. Which commit do you mean?`;
    case "several-matches":
      return `${quote(clarification.written)} can mean several things: ${clarification.matches.map(describeMatch).join(", ")}. Which one do you mean?`;
    case "not-a-branch":
      return `${quote(clarification.written)} is not a branch. Name a branch, or give an explicit base and head.`;
    case "no-current-branch":
      return "No branch is checked out. Which branch or range should be reviewed?";
    case "local-work":
      return [
        "This branch has uncommitted work. A review reads commits only. Leave this work out?",
        ...listPaths("Uncommitted", clarification.localWork),
      ].join("\n");
    case "unobserved-local-work":
      return "This branch is checked out, so it may have uncommitted work. That was not inspected. Review the commits only?";
    case "missing-target":
      return `Nothing shows which branch ${quote(clarification.head)} will merge into. Which one is it?`;
    case "unclear-target":
      return `It is not clear which branch ${quote(clarification.head)} will merge into. The settings point to ${quoteAll(clarification.evidence)}. Which one is it?`;
    case "unproven-branch-point":
      return "Old commits were missing at some point during the check, so it is not clear where the branches split. Fetch the full history and try again, or give an explicit base and head.";
    case "no-common-ancestor":
      return "The two branches share no history. Which base and head should be compared?";
    case "several-common-ancestors":
      return `The two branches have several closest common ancestors: ${clarification.ancestors.join(", ")}. Which one is the base?`;
    case "nothing-committed":
      return "The base and the head are the same commit, so there is no committed change. Which range should be reviewed?";
    default:
      return clarification satisfies never;
  }
}

function describeMatch(match: ResolvedRevision): string {
  const name = match.kind === "moving" ? match.ref : match.tag;

  return name === undefined
    ? `commit ${match.commitId}`
    : `${quote(name)} at ${match.commitId}`;
}

function quoteAll(texts: readonly string[]): string {
  return texts.map(quote).join(", ");
}

/**
 * Escapes control, format and line separator characters, so a file name cannot
 * add a line or change the reading order.
 */
function quote(text: string): string {
  return JSON.stringify(text).replace(
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,
    (character) => `\\u{${character.codePointAt(0)?.toString(16)}}`,
  );
}

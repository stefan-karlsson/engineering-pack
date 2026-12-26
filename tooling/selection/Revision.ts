/**
 * What a developer writes to name a commit: a branch, a tag, HEAD or a commit
 * id, and optional steps back from it, as in `main~2`.
 */
export interface Revision {
  readonly name: string;
  readonly steps: string;
}

/**
 * Like Git, this refuses an ordinary space and the control characters of ASCII.
 * Every other space, control character or line separator can be in a name.
 */
const revisionPattern =
  /^(?!-)(?<name>[^ [\p{Cc}&&\p{ASCII}]~^:?*\[\\]+)(?<steps>(?:[~^]\d*)*)$/v;

/** Names that Git uses for its own work, such as `FETCH_HEAD`. */
const reservedName =
  /^(?:[A-Z_]+_HEAD|AUTO_MERGE|MERGE_AUTOSTASH|BISECT_EXPECTED_REV|NOTES_MERGE_(?:PARTIAL|REF))$/;

const supportedRef = /^refs\/(?:heads|remotes|tags)\/./s;

/**
 * Returns undefined for text that is not one plain revision: an option such as
 * `--all`, a range such as `a..b`, a path such as `main:file`, or a reflog
 * position such as `main@{1}`.
 */
export function parseRevision(text: string): Revision | undefined {
  const { name, steps } = revisionPattern.exec(text)?.groups ?? {};
  // Half a surrogate pair would reach Git as another character.
  if (name === undefined || steps === undefined || !text.isWellFormed()) {
    return undefined;
  }
  if (name.includes("..") || name.includes("@{")) {
    return undefined;
  }

  return { name: name === "@" ? "HEAD" : name, steps };
}

/**
 * Says whether Git moves this name on its own. Git reads it before a branch of
 * the same name, so only a full name such as `refs/heads/FETCH_HEAD` is clear.
 */
export function isReservedName({ name }: Revision): boolean {
  return reservedName.test(name);
}

/**
 * Returns every branch, remote branch and tag a name can mean, as full ref
 * names. Other refs, such as `refs/stash`, are not supported.
 */
export function listPossibleRefs(name: string): readonly string[] {
  const possible = name.startsWith("refs/")
    ? [name]
    : [
        `refs/${name}`,
        `refs/tags/${name}`,
        `refs/heads/${name}`,
        `refs/remotes/${name}`,
        `refs/remotes/${name}/HEAD`,
      ];

  return possible.filter((ref) => supportedRef.test(ref));
}

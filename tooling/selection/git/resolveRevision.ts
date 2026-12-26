import { type CommitId, parseCommitId } from "../CommitId.ts";
import type { ResolvedRevision } from "../Repository.ts";
import { listPossibleRefs, type Revision } from "../Revision.ts";
import {
  type GitQuestions,
  toLine,
  toLines,
  toTextLines,
} from "./GitQuestions.ts";

const shortestId = 4;

const hexText = /^[0-9a-f]+$/i;

/** The digits of a full commit id, by the object format of the repository. */
const idLengths = new Map([
  ["sha1", 40],
  ["sha256", 64],
]);

const tagPrefix = "refs/tags/";

interface Ref {
  readonly name: string;
  readonly objectId: string;
}

/**
 * Returns every commit a revision can mean, where Git itself would pick one.
 * The refs and ids are looked up exactly. Git's own reading of the name is only
 * a check: when it is yet another commit, the name is not clear.
 */
export async function resolveRevision(
  git: GitQuestions,
  revision: Revision,
): Promise<readonly ResolvedRevision[]> {
  const { name, steps } = revision;
  if (name === "HEAD") {
    const branch = await findCurrentBranch(git);
    // HEAD can point to a ref that is refused by name. A later check, which
    // uses that name, could never find it again.
    if (branch !== undefined && listPossibleRefs(branch).length === 0) {
      return [];
    }

    const ref = branch ?? name;
    const tip = await findTip(git, ref);

    return tip === undefined
      ? []
      : followRef(git, { ref: { name: ref, objectId: tip }, steps });
  }

  const idLength = hexText.test(name) ? await findIdLength(git) : 0;
  // A full commit id is never a branch name, as in Git itself.
  const isFullId = name.length === idLength;
  const refs = isFullId ? [] : await listRefs(git, listPossibleRefs(name));
  const mayBeId = name.length >= shortestId && name.length <= idLength;
  const objectIds = mayBeId ? await listObjectIds(git, name) : [];
  const matches = [
    ...(await Promise.all(refs.map((ref) => followRef(git, { ref, steps })))),
    await pinObjects(git, { objectIds, steps }),
  ].flat();

  return matches.length === 0 || isFullId || name.startsWith("refs/")
    ? matches
    : [
        ...matches,
        ...(await findOtherMeaning(git, {
          revision,
          known: [...refs.map(({ objectId }) => objectId), ...objectIds],
        })),
      ];
}

/** Returns undefined for a detached HEAD. */
export async function findCurrentBranch(
  git: GitQuestions,
): Promise<string | undefined> {
  const branch = toLine(await git.find("symbolic-ref", "--quiet", "HEAD"));

  return branch === "" ? undefined : branch;
}

export async function findTip(
  git: GitQuestions,
  ref: string,
): Promise<CommitId | undefined> {
  if (ref === "HEAD") {
    return findCommit(git, ref);
  }

  const [found] = await listRefs(git, [ref]);

  return found && findCommit(git, found.objectId);
}

async function followRef(
  git: GitQuestions,
  input: { readonly ref: Ref; readonly steps: string },
): Promise<readonly ResolvedRevision[]> {
  const { ref, steps } = input;
  const tip = await findCommit(git, ref.objectId);
  const commitId = await findCommit(git, `${ref.objectId}${steps}`);
  if (tip === undefined || commitId === undefined) {
    return [];
  }

  return ref.name.startsWith(tagPrefix)
    ? [{ kind: "pinned", commitId, tag: ref.name }]
    : [{ kind: "moving", ref: ref.name, tip, steps, commitId }];
}

async function findIdLength(git: GitQuestions): Promise<number> {
  const format = toLine(await git.ask("rev-parse", "--show-object-format"));
  const length = idLengths.get(format);
  if (length === undefined) {
    throw new Error(
      "The repository has an object format this code cannot read.",
    );
  }

  return length;
}

async function listObjectIds(
  git: GitQuestions,
  start: string,
): Promise<readonly string[]> {
  return toLines(await git.ask("rev-parse", `--disambiguate=${start}`));
}

async function pinObjects(
  git: GitQuestions,
  input: { readonly objectIds: readonly string[]; readonly steps: string },
): Promise<readonly ResolvedRevision[]> {
  const { objectIds, steps } = input;
  const commitIds = await Promise.all(
    objectIds.map((objectId) => findCommit(git, `${objectId}${steps}`)),
  );
  const found = new Set(commitIds.filter((id) => id !== undefined));

  return [...found].map((commitId) => ({ kind: "pinned", commitId }));
}

/** Finds a file such as `.git/release` that Git reads before a branch. */
async function findOtherMeaning(
  git: GitQuestions,
  input: { readonly revision: Revision; readonly known: readonly string[] },
): Promise<readonly ResolvedRevision[]> {
  const { revision, known } = input;
  const { name, steps } = revision;
  const byGit = await findCommit(git, name);
  const knownCommits = await Promise.all(
    known.map((objectId) => findCommit(git, objectId)),
  );

  return byGit === undefined || knownCommits.includes(byGit)
    ? []
    : pinObjects(git, { objectIds: [byGit], steps });
}

async function listRefs(
  git: GitQuestions,
  names: readonly string[],
): Promise<readonly Ref[]> {
  if (names.length === 0) {
    return [];
  }

  const refs = toTextLines(
    await git.ask(
      "for-each-ref",
      "--format=%(objectname) %(refname)",
      ...names,
    ),
  ).map((line) => {
    const [objectId = "", name = ""] = line.split(" ");
    return { name, objectId };
  });

  // Git also lists refs below a name, so only the exact names count.
  return refs.filter(({ name }) => names.includes(name));
}

/** Takes an object id or a name, with optional steps back. */
async function findCommit(
  git: GitQuestions,
  text: string,
): Promise<CommitId | undefined> {
  const answer = await git.find(
    "rev-parse",
    "--verify",
    "--quiet",
    "--end-of-options",
    `${text}^{commit}`,
  );

  return parseCommitId(toLine(answer));
}

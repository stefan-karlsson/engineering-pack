import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** What the stand-ins cannot tell Git. Plain data, so it can be a JSON file. */
export interface CommitGraph {
  /** The parents of each stand-in, by its id. */
  readonly parents: Readonly<Record<string, readonly string[]>>;
  /** The stand-in that each annotated tag points to, by the id of the tag. */
  readonly tags: Readonly<Record<string, string>>;
}

export interface SimulateCommitsInput {
  readonly graph: CommitGraph;
  /** The `.git` folder that all worktrees share. */
  readonly gitFolder: string;
  readonly parameters: readonly string[];
  /** Asks the real Git what a name without steps points to. */
  readonly findObject: (name: string) => Promise<string>;
}

type FindParents = (id: string) => readonly string[];

const commitQuestion = /^(?<name>[^~^]+)(?<steps>(?:[~^]\d*)*)\^\{commit\}$/;

/**
 * Answers the two questions that need real commits: which commit a name and its
 * steps lead to, and what two commits have in common. Returns undefined for any
 * other question, which then goes to the real Git. This is a simulation. It
 * shows how the code uses such answers, not that Git gives them.
 */
export async function simulateCommits(
  input: SimulateCommitsInput,
): Promise<string | undefined> {
  const { graph, gitFolder, parameters, findObject } = input;
  const findParents = createParentFinder(graph, gitFolder);
  const last = parameters.at(-1) ?? "";
  const [command, , one = "", other = ""] = parameters;
  if (command === "merge-base") {
    return listClosest(one, other, findParents)
      .map((id) => `${id}\n`)
      .join("");
  }

  const { name, steps = "" } = commitQuestion.exec(last)?.groups ?? {};
  if (command !== "rev-parse" || name === undefined) {
    return undefined;
  }

  // For Git too, a full id is itself. `acceptance/` compares that with Git.
  const isKnownId = name in graph.parents || name in graph.tags;
  const objectId = isKnownId ? name : (await findObject(name)).trim();
  const start = graph.tags[objectId] ?? objectId;
  if (graph.parents[start] === undefined) {
    return undefined;
  }

  const id = followSteps({ start, steps, findParents });

  return id === undefined ? "" : `${id}\n`;
}

/** Leaves out the parents that a shallow clone lacks, in any spelling. */
function createParentFinder(
  { parents }: CommitGraph,
  gitFolder: string,
): FindParents {
  const path = join(gitFolder, "shallow");
  const isFile = lstatSync(path, { throwIfNoEntry: false })?.isFile() ?? false;
  const cut = new Set(
    (isFile ? readFileSync(path, "utf8") : "").toLowerCase().split(/\s+/),
  );

  return (id) => (cut.has(id) ? [] : (parents[id] ?? []));
}

function followSteps(input: {
  readonly start: string;
  readonly steps: string;
  readonly findParents: FindParents;
}): string | undefined {
  const { start, steps, findParents } = input;
  // `~3` is three times the first parent. `^0` stays at the commit.
  const positions = [...steps.matchAll(/[~^]\d*/g)].flatMap(([step]) => {
    const count = step.length === 1 ? 1 : Number(step.slice(1));

    return step.startsWith("~") ? Array<number>(count).fill(1) : [count];
  });

  return positions
    .filter((position) => position > 0)
    .reduce<string | undefined>(
      (id, position) => id && findParents(id)[position - 1],
      start,
    );
}

/** Common ancestors that no other common ancestor builds on. */
function listClosest(
  one: string,
  other: string,
  findParents: FindParents,
): readonly string[] {
  const fromOther = listReachable(other, findParents);
  const common = [...listReachable(one, findParents)].filter((id) =>
    fromOther.has(id),
  );

  return common.filter(
    (id) =>
      !common.some(
        (later) => later !== id && listReachable(later, findParents).has(id),
      ),
  );
}

function listReachable(
  start: string,
  findParents: FindParents,
): ReadonlySet<string> {
  const reached = new Set([start]);
  // A set also visits what is added while it is walked.
  for (const id of reached) {
    for (const parent of findParents(id)) {
      reached.add(parent);
    }
  }

  return reached;
}

import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { deflateSync } from "node:zlib";

import type { CommitId } from "../../CommitId.ts";
import {
  createGitRepository,
  createRepository,
} from "../../git/createGitRepository.ts";
import {
  createGitQuestions,
  type GitQuestions,
  toLine,
} from "../../git/GitQuestions.ts";
import type { Repository } from "../../index.ts";
import { createDisposableFolder, setUpGit } from "../disposableFolder.ts";
import { type CommitName, clipFeed, commitNames, person } from "./clipFeed.ts";
import {
  type CommitKind,
  computeObjects,
  createObject,
  createTree,
  type GitObject,
  type ObjectFormat,
  toCommitId,
} from "./computeObjects.ts";
import { type CommitGraph, simulateCommits } from "./simulateCommits.ts";

/**
 * A disposable repository that holds the invented history. `main` is checked in
 * as `origin/main`, the default branch of `origin`. The branch `pinned-clips`
 * is checked out, with an empty index and no files.
 */
export interface History extends AsyncDisposable {
  readonly format: ObjectFormat;
  /** The checkout. Its `.git` folder is inside. */
  readonly folder: string;
  readonly gitFolder: string;
  /** Beside the checkout, for markers and other files that are not in it. */
  readonly outside: string;
  readonly ids: Readonly<Record<CommitName, CommitId>>;
  readonly trees: Readonly<Record<CommitName, string>>;
  readonly repository: Repository;
  readonly graph: CommitGraph;
  /** Reads the same history from another folder, or with another limit. */
  open(input: {
    readonly folder?: string;
    readonly timeLimit?: number;
  }): Repository;
  git(...parameters: readonly string[]): string;
  /** Points a ref, or another file of `.git`, to a commit or an object id. */
  point(
    ref: string,
    commit: CommitName | { readonly id: string },
  ): Promise<void>;
  removeRef(ref: string): Promise<void>;
  /** Makes an annotated tag and returns its id. */
  addTag(name: string, commit: CommitName): Promise<string>;
  addBlob(content: string | Buffer): Promise<string>;
  /**
   * Adds a commit without parents, or its stand-in. It holds one folder with
   * these entries, whose names are bytes and are sorted by the caller.
   */
  addCommit(entries: readonly RawEntry[]): Promise<CommitId>;
  /** Fills the index and the checkout with the files of a commit. */
  checkOutFiles(commit: CommitName): void;
}

export interface RawEntry {
  readonly name: Buffer;
  readonly mode: string;
  readonly id: string;
}

const testTimeLimit = 20_000;

export async function createHistory(input: {
  readonly format: ObjectFormat;
  readonly kind: CommitKind;
}): Promise<History> {
  const { format, kind } = input;
  const place = await createDisposableFolder();
  const folder = join(place.path, "clip-feed");
  const gitFolder = join(folder, ".git");
  const outside = join(place.path, "outside");
  await Promise.all([mkdir(folder), mkdir(outside)]);
  setUpGit({
    folder,
    parameters: ["init", "--quiet", `--object-format=${format}`],
  });
  const { objects, ids, trees } = computeObjects(format, kind);
  await Promise.all(objects.map((object) => storeObject(gitFolder, object)));

  const tags: Record<string, string> = {};
  const parents: Record<string, readonly string[]> = Object.fromEntries(
    commitNames.map((name) => [
      ids[name],
      clipFeed[name].parents.map((parent) => ids[parent]),
    ]),
  );
  const graph: CommitGraph = { parents, tags };

  async function store(
    type: GitObject["type"],
    content: string | Buffer,
  ): Promise<string> {
    const object = createObject({
      format,
      type,
      content: Buffer.from(content),
    });
    await storeObject(gitFolder, object);

    return object.id;
  }

  const history: History = {
    format,
    folder,
    gitFolder,
    outside,
    ids,
    trees,
    graph,
    repository: open({}),
    open,
    git: (...parameters) => setUpGit({ folder, parameters }),
    point: async (ref, commit) => {
      const id = typeof commit === "string" ? ids[commit] : commit.id;
      await writeInside(gitFolder, ref, `${id}\n`);
    },
    removeRef: (ref) => rm(join(gitFolder, ref)),
    addTag: async (name, commit) => {
      const id = await store(
        "tag",
        `object ${ids[commit]}\ntype ${kind === "commit" ? "commit" : "tag"}\ntag ${name}\ntagger ${person} 1700000000 +0000\n\nRelease\n`,
      );
      tags[id] = ids[commit];
      await writeInside(gitFolder, `refs/tags/${name}`, `${id}\n`);

      return id;
    },
    addBlob: (content) => store("blob", content),
    addCommit: async (entries) => {
      const tree = await store("tree", createTree(entries));
      const id = toCommitId(
        await store(
          kind === "commit" ? "commit" : "tag",
          kind === "commit"
            ? `tree ${tree}\nauthor ${person} 1700000000 +0000\ncommitter ${person} 1700000000 +0000\n\nClip feed: extra\n`
            : `object ${tree}\ntype tree\ntag stand-in\ntagger ${person} 1700000000 +0000\n\nStands for a commit.\n`,
        ),
      );
      parents[id] = [];

      return id;
    },
    checkOutFiles: (commit) => {
      setUpGit({ folder, parameters: ["read-tree", trees[commit]] });
      setUpGit({ folder, parameters: ["checkout-index", "--all", "--force"] });
    },
    [Symbol.asyncDispose]: () => place[Symbol.asyncDispose](),
  };

  function open(options: {
    readonly folder?: string;
    readonly timeLimit?: number;
  }): Repository {
    const { folder: from = folder, timeLimit = testTimeLimit } = options;
    if (kind === "commit") {
      return createGitRepository(from, { timeLimit });
    }

    return createRepository(
      addSimulatedCommits({
        git: createGitQuestions({ folder: from, timeLimit }),
        graph,
        gitFolder,
      }),
    );
  }

  await history.point("refs/heads/pinned-clips", "pinned");
  await history.point("refs/remotes/origin/main", "main");
  await writeInside(
    gitFolder,
    "refs/remotes/origin/HEAD",
    "ref: refs/remotes/origin/main\n",
  );
  await writeInside(gitFolder, "HEAD", "ref: refs/heads/pinned-clips\n");

  return history;
}

export async function writeInside(
  folder: string,
  path: string,
  text: string,
): Promise<void> {
  await mkdir(dirname(join(folder, path)), { recursive: true });
  await writeFile(join(folder, path), text);
}

/** Sends the questions about commits to the simulation, the rest to Git. */
function addSimulatedCommits(input: {
  readonly git: GitQuestions;
  readonly graph: CommitGraph;
  readonly gitFolder: string;
}): GitQuestions {
  const { git, graph, gitFolder } = input;
  function answerWith(ask: GitQuestions["ask"]): GitQuestions["ask"] {
    return async (...parameters) => {
      const answer = await simulateCommits({
        graph,
        gitFolder,
        parameters,
        findObject: async (name) =>
          toLine(
            await git.find(
              "rev-parse",
              "--verify",
              "--quiet",
              "--end-of-options",
              name,
            ),
          ),
      });

      return answer === undefined
        ? ask(...parameters)
        : Buffer.from(answer, "utf8");
    };
  }

  return { ask: answerWith(git.ask), find: answerWith(git.find) };
}

/** Writes an object the way Git stores a single one. */
async function storeObject(
  gitFolder: string,
  { id, type, content }: GitObject,
): Promise<void> {
  const folder = join(gitFolder, "objects", id.slice(0, 2));
  await mkdir(folder, { recursive: true });
  await writeFile(
    join(folder, id.slice(2)),
    deflateSync(
      Buffer.concat([Buffer.from(`${type} ${content.length}\0`), content]),
    ),
  );
}

import { createHash } from "node:crypto";

import { type CommitId, parseCommitId } from "../../CommitId.ts";
import type { ChangedFile, CommittedEntry } from "../../index.ts";
import {
  type CommitName,
  clipFeed,
  commitNames,
  type FileDesign,
  type Files,
  firstCommitTime,
  person,
} from "./clipFeed.ts";

export type ObjectFormat = "sha1" | "sha256";

export const objectFormats: readonly ObjectFormat[] = ["sha1", "sha256"];

/**
 * What stands for a commit. A `stand-in` is a tag object that points to the
 * files of the commit. Git can compare the files of two of them, but it finds
 * no parents, so no commit exists.
 */
export type CommitKind = "commit" | "stand-in";

export interface GitObject {
  readonly id: string;
  readonly type: "blob" | "tree" | "commit" | "tag";
  readonly content: Buffer;
}

export interface HistoryObjects {
  readonly objects: readonly GitObject[];
  /** The id of each commit, or of its stand-in. */
  readonly ids: Readonly<Record<CommitName, CommitId>>;
  readonly trees: Readonly<Record<CommitName, string>>;
}

interface ObjectStore {
  readonly add: (type: GitObject["type"], content: Buffer) => string;
  readonly addFile: (file: FileDesign) => string;
}

interface TreeEntry {
  readonly name: string;
  readonly mode: string;
  readonly id: string;
}

const submoduleMode = "160000";

/** Works out every Git object of the invented history, without Git. */
export function computeObjects(
  format: ObjectFormat,
  kind: CommitKind,
): HistoryObjects {
  const objects = new Map<string, GitObject>();
  const ids: Partial<Record<CommitName, CommitId>> = {};
  const trees: Partial<Record<CommitName, string>> = {};

  function add(type: GitObject["type"], content: Buffer): string {
    const object = createObject({ format, type, content });
    objects.set(object.id, object);

    return object.id;
  }

  function addFile(file: FileDesign): string {
    const object = createFileObject(format, file);
    // The commit of a submodule belongs to another repository.
    if (file.mode !== submoduleMode) {
      objects.set(object.id, object);
    }

    return object.id;
  }

  for (const [position, name] of commitNames.entries()) {
    const { files, parents } = clipFeed[name];
    const tree = addTree(files, { add, addFile });
    const time = `${firstCommitTime + position * 60} +0000`;
    const id =
      kind === "commit"
        ? add(
            "commit",
            Buffer.from(
              [
                `tree ${tree}`,
                ...parents.map((parent) => `parent ${ids[parent]}`),
                `author ${person} ${time}`,
                `committer ${person} ${time}`,
                "",
                `Clip feed: ${name}`,
                "",
              ].join("\n"),
            ),
          )
        : add("tag", createStandIn({ tree, name, time }));
    trees[name] = tree;
    ids[name] = toCommitId(id);
  }

  return {
    objects: [...objects.values()],
    ids: ids as Record<CommitName, CommitId>,
    trees: trees as Record<CommitName, string>,
  };
}

export function createObject(input: {
  readonly format: ObjectFormat;
  readonly type: GitObject["type"];
  readonly content: Buffer;
}): GitObject {
  const { format, type, content } = input;
  const id = createHash(format)
    .update(`${type} ${content.length}\0`)
    .update(content)
    .digest("hex");

  return { id, type, content };
}

/** Compares two file designs, without Git. */
export function listDesignedChanges(input: {
  readonly format: ObjectFormat;
  readonly base: CommitName;
  readonly head: CommitName;
}): readonly ChangedFile[] {
  const { format, base, head } = input;
  const before = clipFeed[base].files;
  const after = clipFeed[head].files;

  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .sort(compareBytes)
    .map((path) => ({
      path,
      before: toEntry(format, before[path]),
      after: toEntry(format, after[path]),
    }))
    .filter(
      (file) => JSON.stringify(file.before) !== JSON.stringify(file.after),
    );
}

export function toCommitId(text: string): CommitId {
  const id = parseCommitId(text);
  if (id === undefined) {
    throw new Error(`${text} is not a commit id.`);
  }

  return id;
}

function toEntry(
  format: ObjectFormat,
  file: FileDesign | undefined,
): CommittedEntry | undefined {
  if (file === undefined) {
    return undefined;
  }

  const { id } = createFileObject(format, file);

  return file.mode === submoduleMode
    ? { kind: "submodule", commitId: id }
    : { kind: "file", mode: file.mode, blobId: id };
}

/** Gives the blob of a file, or the commit that a submodule points to. */
function createFileObject(format: ObjectFormat, file: FileDesign): GitObject {
  return createObject({
    format,
    type: file.mode === submoduleMode ? "commit" : "blob",
    content: Buffer.from(file.text),
  });
}

function createStandIn(input: {
  readonly tree: string;
  readonly name: CommitName;
  readonly time: string;
}): Buffer {
  const { tree, name, time } = input;

  return Buffer.from(
    [
      `object ${tree}`,
      "type tree",
      `tag stand-in-${name}`,
      `tagger ${person} ${time}`,
      "",
      `Stands for the commit ${name}.`,
      "",
    ].join("\n"),
  );
}

function addTree(files: Files, store: ObjectStore): string {
  const byTop = Map.groupBy(
    Object.entries(files),
    ([path]) => path.split("/")[0] ?? "",
  );
  const entries = [...byTop].map(([name, group]): TreeEntry => {
    const file = files[name];
    if (file !== undefined) {
      return { name, mode: file.mode, id: store.addFile(file) };
    }

    const inside = Object.fromEntries(
      group.map(([path, each]) => [path.slice(name.length + 1), each]),
    );

    return { name, mode: "40000", id: addTree(inside, store) };
  });

  return store.add(
    "tree",
    createTree(
      entries
        .sort((one, other) => compareBytes(toSortName(one), toSortName(other)))
        .map((entry) => ({ ...entry, name: Buffer.from(entry.name) })),
    ),
  );
}

/** Writes sorted entries the way Git stores a folder. */
export function createTree(
  entries: readonly {
    readonly name: Buffer;
    readonly mode: string;
    readonly id: string;
  }[],
): Buffer {
  return Buffer.concat(
    entries.flatMap(({ name, mode, id }) => [
      Buffer.from(`${mode} `),
      name,
      Buffer.from([0]),
      Buffer.from(id, "hex"),
    ]),
  );
}

/** Git sorts a folder as if its name ended with a slash. */
function toSortName({ name, mode }: TreeEntry): string {
  return mode === "40000" ? `${name}/` : name;
}

function compareBytes(one: string, other: string): number {
  return Buffer.compare(Buffer.from(one), Buffer.from(other));
}

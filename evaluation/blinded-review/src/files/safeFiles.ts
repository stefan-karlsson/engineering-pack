import { constants } from 'node:fs';
import {
  lstat,
  mkdir,
  open,
  readdir,
  realpath,
  writeFile,
} from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import type * as zod from 'zod';

/** One file of a case, a reviewer input or a reader packet. */
interface TextFile {
  /** Relative to the folder that holds the file, with forward slashes. */
  readonly path: string;
  readonly text: string;
  readonly isExecutable: boolean;
}

interface ReadContractInput<Schema extends zod.ZodType> {
  readonly path: string;
  readonly schema: Schema;
}

interface ParseContractInput<Schema extends zod.ZodType>
  extends ReadContractInput<Schema> {
  readonly text: string;
}

const gitFiles = new Set(['.git', '.gitattributes', '.gitmodules']);
const openWithoutFollowing =
  constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;

/**
 * Reads a regular UTF-8 text file. Refuses a symbolic link, a hard link and a
 * special file, because each can bring in text from outside its folder.
 */
async function readTextFile(path: string) {
  const handle = await open(path, openWithoutFollowing).catch(
    (error: NodeJS.ErrnoException) => {
      throw new Error(
        error.code === 'ELOOP'
          ? `${path} is a link.`
          : `${path} cannot be read. ${error.message}`,
        { cause: error },
      );
    },
  );

  try {
    const status = await handle.stat();

    if (!status.isFile() || status.nlink !== 1) {
      throw new Error(`${path} is linked or is not a regular file.`);
    }

    return {
      text: toText({ path, bytes: await handle.readFile() }),
      isExecutable: (status.mode & constants.S_IXUSR) !== 0,
    };
  } finally {
    await handle.close();
  }
}

function toText(file: { readonly path: string; readonly bytes: Uint8Array }) {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      file.bytes,
    );
  } catch (error) {
    throw new Error(`${file.path} is not UTF-8 text.`, { cause: error });
  }
}

/** Refuses a linked folder, also when its path ends in a slash. */
async function checkRealFolder(folder: string) {
  if (!(await lstat(resolve(folder))).isDirectory()) {
    throw new Error(`${folder} is a link or is not a folder.`);
  }
}

/** Reads every file below a folder. Refuses links and Git metadata. */
async function readTextFiles(folder: string): Promise<readonly TextFile[]> {
  await checkRealFolder(folder);
  const entries = await readdir(folder, {
    recursive: true,
    withFileTypes: true,
  });
  const names = new Set(entries.map((entry) => entry.name));

  for (const entry of entries) {
    const path = join(entry.parentPath, entry.name);

    if (!entry.isFile() && !entry.isDirectory()) {
      throw new Error(`${path} is a link or a special file.`);
    }

    if (gitFiles.has(entry.name.toLowerCase())) {
      throw new Error(`${path} is Git metadata.`);
    }
  }

  if (['HEAD', 'objects', 'refs'].every((name) => names.has(name))) {
    throw new Error(`${folder} holds a bare Git repository.`);
  }

  const paths = entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .toSorted();

  return Promise.all(
    paths.map(async (path) => ({
      path: relative(folder, path).replaceAll(sep, '/'),
      ...(await readTextFile(path)),
    })),
  );
}

async function readContract<Schema extends zod.ZodType>(
  input: ReadContractInput<Schema>,
) {
  const { text } = await readTextFile(input.path);

  return parseContract({ ...input, text });
}

function parseContract<Schema extends zod.ZodType>(
  input: ParseContractInput<Schema>,
) {
  const { path, schema, text } = input;
  const parsed = schema.safeParse(JSON.parse(text));

  if (!parsed.success) {
    const problems = parsed.error.issues.map(
      (issue) => `${issue.path.join('.')}: ${issue.message}`,
    );
    throw new Error(`${path} is not valid. ${problems.join(' ')}`);
  }

  return parsed.data;
}

interface SeparateFoldersInput {
  /** A folder that does not exist yet needs a parent that does. */
  readonly folders: readonly string[];
  /** Real paths from earlier. These folders may be gone. */
  readonly realPaths?: readonly string[];
}

/** Refuses folders that hold one another, so a copy of one leaks no other. */
async function checkSeparateFolders(input: SeparateFoldersInput) {
  const { folders, realPaths = [] } = input;
  const paths = [...(await Promise.all(folders.map(toRealPath))), ...realPaths];

  for (const [index, path] of paths.entries()) {
    const holder = paths.find(
      (other, otherIndex) =>
        otherIndex !== index && `${path}${sep}`.startsWith(`${other}${sep}`),
    );

    if (holder) {
      throw new Error(`${path} must be outside ${holder}.`);
    }
  }
}

/** Follows every link. The folder itself may not exist yet. */
async function toRealPath(folder: string) {
  const path = resolve(folder);

  try {
    return await realpath(path);
  } catch (error) {
    if (!isMissing(error)) {
      throw error;
    }

    return join(await realpath(dirname(path)), basename(path));
  }
}

/** Tells a path that is not there from one that cannot be looked at. */
function isMissing(error: unknown) {
  return (error as NodeJS.ErrnoException).code === 'ENOENT';
}

/** Refuses a path that exists, a broken link included. */
async function checkUnused(path: string) {
  if (await isUsed(path)) {
    throw new Error(`${path} already exists.`);
  }
}

/** Fails when nobody can tell. */
async function isUsed(path: string) {
  try {
    await lstat(path);

    return true;
  } catch (error) {
    if (isMissing(error)) {
      return false;
    }

    throw error;
  }
}

interface WriteFolderInput {
  readonly folder: string;
  readonly files: readonly TextFile[];
}

/** Writes a new folder that only its owner can open. */
async function writeFolder(input: WriteFolderInput) {
  await mkdir(input.folder, { mode: 0o700 });
  await writeFiles(input);
}

/** Writes new files into a folder that exists. */
async function writeFiles(input: WriteFolderInput) {
  const { folder, files } = input;

  for (const { path, text, isExecutable } of files) {
    const target = join(folder, path);
    await mkdir(dirname(target), { recursive: true, mode: 0o700 });
    await writeFile(target, text, {
      flag: 'wx',
      flush: true,
      mode: isExecutable ? 0o700 : 0o600,
    });
  }
}

interface ToJsonFileInput {
  readonly path: string;
  readonly value: unknown;
}

function toJsonFile(input: ToJsonFileInput): TextFile {
  const { path, value } = input;

  return {
    path,
    text: `${JSON.stringify(value, null, 2)}\n`,
    isExecutable: false,
  };
}

export type { TextFile };
export {
  checkRealFolder,
  checkSeparateFolders,
  checkUnused,
  isMissing,
  isUsed,
  parseContract,
  readContract,
  readTextFile,
  readTextFiles,
  toJsonFile,
  toRealPath,
  writeFiles,
  writeFolder,
};

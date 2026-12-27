import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const packageFolder = join(import.meta.dirname, '..');

interface ToToolInput {
  readonly packageName: string;
  /** Relative to the folder of the tool. */
  readonly file: string;
  /** The folder whose package.json pins the tool. */
  readonly folder?: string;
}

/**
 * Finds a tool, and refuses one that is missing or has another version than
 * package.json pins. Node also looks in parent folders, so another version can
 * turn up without a word.
 */
function toTool(input: ToToolInput) {
  const { packageName, file, folder = packageFolder } = input;
  const pinned = readManifest(join(folder, 'package.json')).devDependencies?.[
    packageName
  ];
  const manifest = findManifest({ packageName, folder });

  if (!manifest) {
    throw new Error(
      `${packageName} ${pinned} is not installed. Install the packages first.`,
    );
  }

  const { version } = readManifest(manifest);

  if (version !== pinned) {
    throw new Error(
      `${packageName} must be ${pinned}, and ${dirname(manifest)} is ${version}.`,
    );
  }

  return join(dirname(manifest), file);
}

interface FindManifestInput {
  readonly packageName: string;
  readonly folder: string;
}

function findManifest(input: FindManifestInput) {
  const { packageName, folder } = input;

  try {
    return createRequire(join(folder, 'package.json')).resolve(
      `${packageName}/package.json`,
    );
  } catch {
    return undefined;
  }
}

interface Manifest {
  readonly version?: string;
  readonly devDependencies?: Readonly<Record<string, string>>;
}

function readManifest(path: string): Manifest {
  return JSON.parse(readFileSync(path, 'utf8'));
}

export { toTool };

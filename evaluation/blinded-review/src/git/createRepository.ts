import { execFile } from 'node:child_process';
import { mkdir, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import {
  checkSeparateFolders,
  readTextFiles,
  type TextFile,
  writeFiles,
} from '../files/safeFiles.ts';

const run = promisify(execFile);
const neutralGit = {
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_TEMPLATE_DIR: '',
  GIT_AUTHOR_NAME: 'Author',
  GIT_AUTHOR_EMAIL: 'author@example.invalid',
  GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z',
  GIT_COMMITTER_NAME: 'Author',
  GIT_COMMITTER_EMAIL: 'author@example.invalid',
  GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z',
};

interface CreateRepositoryInput {
  /** One exported reviewer input. */
  readonly inputFolder: string;
  readonly outFolder: string;
}

/**
 * Turns one exported input into a repository of two commits. This is the only
 * code here that writes to Git. No other command and no offline check uses it.
 */
async function createRepository(input: CreateRepositoryInput) {
  const { inputFolder, outFolder } = input;
  const files = await readTextFiles(inputFolder);
  const change = files.find(({ path }) => path === 'change.md');

  if (!change) {
    throw new Error(`${inputFolder} is not a reviewer input.`);
  }

  await checkSeparateFolders({ folders: [inputFolder, outFolder] });
  await mkdir(outFolder, { mode: 0o700 });
  await runGit(outFolder, ['init', '--quiet', '--initial-branch=main']);
  const base = await commitVersion({
    outFolder,
    files,
    version: 'base',
    message: 'Start of the project',
  });
  const head = await commitVersion({
    outFolder,
    files,
    version: 'head',
    message: change.text,
  });

  return { base, head };
}

interface CommitVersionInput {
  readonly outFolder: string;
  readonly files: readonly TextFile[];
  readonly version: 'base' | 'head';
  readonly message: string;
}

async function commitVersion(input: CommitVersionInput) {
  const { outFolder, files, version, message } = input;
  const old = (await readdir(outFolder)).filter((name) => name !== '.git');
  await Promise.all(
    old.map((name) => rm(join(outFolder, name), { recursive: true })),
  );
  await writeFiles({
    folder: outFolder,
    files: files
      .filter(({ path }) => path.startsWith(`${version}/`))
      .map((file) => ({ ...file, path: file.path.slice(version.length + 1) })),
  });
  await runGit(outFolder, ['add', '--all', '--force']);
  await runGit(outFolder, ['commit', '--quiet', `--message=${message}`]);

  return (await runGit(outFolder, ['rev-parse', 'HEAD'])).trim();
}

async function runGit(folder: string, args: readonly string[]) {
  const { stdout } = await run('git', ['-C', folder, ...args], {
    env: { PATH: process.env.PATH, ...neutralGit },
  });

  return stdout;
}

export { createRepository };

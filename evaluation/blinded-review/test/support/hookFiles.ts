import files from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';

type HookedFunction =
  'lstat' | 'mkdir' | 'open' | 'realpath' | 'rename' | 'writeFile';

interface HookFilesInput {
  readonly name: HookedFunction;
  readonly before?: (target: string) => unknown;
  readonly after?: (target: string) => unknown;
}

/** Runs something around every call of one file function, until it is undone. */
function hookFiles(input: HookFilesInput) {
  const { name, before, after } = input;
  const original = files[name] as (...args: unknown[]) => Promise<unknown>;
  const set = (value: unknown) => {
    Object.assign(files, { [name]: value });
    syncBuiltinESMExports();
  };
  set(async (...args: unknown[]) => {
    const target = String(name === 'rename' ? args[1] : args[0]);
    await before?.(target);
    const result = await original(...args);
    await after?.(target);

    return result;
  });

  return { [Symbol.dispose]: () => set(original) };
}

export { hookFiles };

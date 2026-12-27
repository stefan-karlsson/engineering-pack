import { saveResults } from '../../src/grading/finishBatch.ts';
import { releaseKeys } from '../../src/grading/keyRelease.ts';
import { hookFiles } from './hookFiles.ts';

/** What a step shows with its last rename, and the step itself. */
const steps = {
  release: { shown: '/released', run: releaseKeys },
  finish: { shown: '/private/results-1.json', run: saveResults },
};
type StepName = keyof typeof steps;

/** Runs one step and kills itself around the rename that shows its files. */
const [name = '', places = '', moment] = process.argv.slice(2);
const { shown, run } = steps[name as StepName];
const die = (target: string) => {
  if (target.endsWith(shown)) {
    process.kill(process.pid, 'SIGKILL');
  }
};
hookFiles({ name: 'rename', [moment === 'after' ? 'after' : 'before']: die });
await run(JSON.parse(places));

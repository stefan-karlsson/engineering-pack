import { resolve } from 'node:path';

/** The part of a Node test event that this reporter reads. */
interface TestEvent {
  readonly type: string;
  readonly data: {
    readonly name?: string;
    readonly file?: string;
    readonly skip?: string | boolean;
    readonly todo?: string | boolean;
    readonly details?: { readonly type?: string };
  };
}

/**
 * A reporter for `node --test` that counts the tests that ran and passed. Node
 * also reports each file without tests as a passed test, named after the file.
 */
async function* reportPassedTests(events: AsyncIterable<TestEvent>) {
  let passed = 0;

  for await (const { type, data } of events) {
    if (type === 'test:pass' && isRealTest(data)) {
      passed += 1;
    }

    if (type === 'test:fail') {
      yield `Failed: ${data.name}\n`;
    }
  }

  yield `Tests passed: ${passed}\n`;
}

function isRealTest(data: TestEvent['data']) {
  const { name = '', file, skip, todo, details } = data;
  const isFile = file !== undefined && resolve(name) === resolve(file);
  const isLeftOut = [skip, todo].some(
    (reason) => reason !== undefined && reason !== false,
  );

  return details?.type !== 'suite' && !isFile && !isLeftOut;
}

// Node loads a reporter by its default export.
export default reportPassedTests;

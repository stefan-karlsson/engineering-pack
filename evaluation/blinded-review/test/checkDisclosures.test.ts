import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  checkDisclosures,
  findKeyTexts,
} from '../src/files/checkDisclosures.ts';

function check(text: string, terms: readonly string[], path = 'notes.md') {
  checkDisclosures({ files: [{ path, text, isExecutable: false }], terms });
}

test('finds a term in other spellings', () => {
  for (const text of [
    'The Short Prompt.',
    'short_prompt',
    'shortPrompt',
    'a short\n  prompt',
    'SHORTPROMPT',
    'short\u200bprompt',
  ]) {
    assert.throws(() => check(text, ['short-prompt']), /short-prompt/, text);
  }
});

test('finds a term in a file name', () => {
  assert.throws(() => check('', ['codex'], 'codex/notes.md'), /codex/);
});

test('leaves a longer word alone', () => {
  check('The stockings are in stock-taking order.', ['stoc', 'king']);
});

test('finds a key name as one word and not as plain words', () => {
  const identifiers = ['feed-shows-muted-pinned'];
  const find = (text: string) =>
    checkDisclosures({
      files: [{ path: 'notes.md', text, isExecutable: false }],
      terms: [],
      identifiers,
    });

  assert.throws(() => find('See feed_shows_muted_pinned.'), /names/);
  assert.throws(() => find('feedShowsMutedPinned'), /names/);
  find('The feed shows muted pinned clips.');
});

test('finds a sentence of a key across lines and punctuation', () => {
  const keyTexts = ['The filter runs on the others only.'];

  assert.deepEqual(
    findKeyTexts({
      text: '1. the filter runs\n   on the others, only',
      keyTexts,
    }),
    keyTexts,
  );
  assert.deepEqual(findKeyTexts({ text: 'The filter runs.', keyTexts }), []);
});

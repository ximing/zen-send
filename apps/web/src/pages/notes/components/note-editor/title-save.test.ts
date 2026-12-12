import assert from 'node:assert/strict';
import test from 'node:test';
import { EditorState } from '@codemirror/state';
import {
  DEFAULT_NOTE_TITLE,
  extractAutoTitleFromContent,
  hasLocalContentEdit,
  resolveAutoTitle,
} from './title-save';

const state = EditorState.create({ doc: 'original title' });

test('does not treat Yjs-style document synchronization as a local edit', () => {
  const update = state.update({ changes: { from: 0, insert: '# synchronized title' } });

  assert.equal(hasLocalContentEdit([update]), false);
});

test('does not treat selection or viewport updates as content edits', () => {
  const update = state.update({ selection: { anchor: 3 } });

  assert.equal(hasLocalContentEdit([update]), false);
});

test('accepts local input, deletion, undo and redo', () => {
  for (const userEvent of ['input', 'delete', 'undo', 'redo']) {
    const update = state.update({
      changes: { from: 0, insert: '# local title' },
      userEvent,
    });

    assert.equal(hasLocalContentEdit([update]), true, userEvent);
  }
});

test('never overwrites an existing custom title even when localStorage flag is absent', () => {
  const next = resolveAutoTitle({
    currentTitle: '工作清单',
    docText: '\n∞∞∞markdown;created=2026-01-01T00:00:00.000Z\n# 其他标题\n正文',
    isManuallyEdited: false,
  });

  assert.equal(next, null);
});

test('never overwrites an existing custom title with default title when body has no heading', () => {
  const next = resolveAutoTitle({
    currentTitle: '部署记录',
    docText: '\n∞∞∞markdown;created=2026-01-01T00:00:00.000Z\n普通内容，没有标题',
    isManuallyEdited: false,
  });

  assert.equal(next, null);
});

test('never overwrites a loading placeholder title', () => {
  const next = resolveAutoTitle({
    currentTitle: '...',
    docText: '\n∞∞∞markdown;created=2026-01-01T00:00:00.000Z\n# 标题',
    isManuallyEdited: false,
  });

  assert.equal(next, null);
});

test('ignores hash comments inside non-markdown code blocks', () => {
  const doc = [
    '',
    '∞∞∞bash;created=2026-01-01T00:00:00.000Z',
    '# deploy script comment',
    'pnpm build',
    '∞∞∞python;created=2026-01-01T00:00:00.000Z',
    '## python comment',
    'print(1)',
  ].join('\n');

  assert.equal(extractAutoTitleFromContent(doc), null);
  assert.equal(
    resolveAutoTitle({
      currentTitle: DEFAULT_NOTE_TITLE,
      docText: doc,
      isManuallyEdited: false,
    }),
    null
  );
});

test('extracts markdown heading for an untitled note', () => {
  const doc = [
    '',
    '∞∞∞bash;created=2026-01-01T00:00:00.000Z',
    '# shell comment should be skipped',
    '∞∞∞markdown;created=2026-01-01T00:00:00.000Z',
    '# 周报总结',
    '内容',
  ].join('\n');

  assert.equal(
    resolveAutoTitle({
      currentTitle: DEFAULT_NOTE_TITLE,
      docText: doc,
      isManuallyEdited: false,
    }),
    '周报总结'
  );
});

test('respects manually edited flag even when title equals default title', () => {
  const next = resolveAutoTitle({
    currentTitle: DEFAULT_NOTE_TITLE,
    docText: '# 新标题',
    isManuallyEdited: true,
  });

  assert.equal(next, null);
});

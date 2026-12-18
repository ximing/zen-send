import assert from 'node:assert/strict';
import test from 'node:test';
import { downloadTransferFile } from './save-download';

test('download opens the attachment url and keeps only the file name', async () => {
  const opened: string[] = [];
  await downloadTransferFile(
    { id: 't1', originalFileName: 'docs/季度报告.txt' },
    async (id) => {
      assert.equal(id, 't1');
      return 'https://files.example/report';
    },
    () => {
      throw new Error('should not notify');
    },
    (url, fileName) => {
      opened.push(`${fileName}|${url}`);
    }
  );

  assert.deepEqual(opened, ['季度报告.txt|https://files.example/report']);
});

test('download reports a failure when the url cannot be created', async () => {
  const messages: string[] = [];
  await downloadTransferFile(
    { id: 't2', originalFileName: 'a.txt' },
    async () => {
      throw new Error('offline');
    },
    (message, type) => {
      messages.push(`${type}:${message}`);
    },
    () => {
      throw new Error('should not save');
    }
  );

  assert.deepEqual(messages, ['error:下载失败，请重试']);
});

test('a second click while the first request is in flight is ignored', async () => {
  let calls = 0;
  let release: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });

  const first = downloadTransferFile(
    { id: 'same', originalFileName: 'a.txt' },
    async () => {
      calls += 1;
      await gate;
      return 'https://files.example/a';
    },
    () => {},
    () => {}
  );
  const second = downloadTransferFile(
    { id: 'same', originalFileName: 'a.txt' },
    async () => {
      calls += 1;
      return 'https://files.example/a';
    },
    () => {},
    () => {}
  );

  release?.();
  await Promise.all([first, second]);
  assert.equal(calls, 1);
});

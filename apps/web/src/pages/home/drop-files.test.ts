import assert from 'node:assert/strict';
import test from 'node:test';
import { hasDraggedFiles, readDroppedFiles, snapshotDroppedSources } from './drop-files';

test('hasDraggedFiles detects OS file drags and ignores plain text/image element drags', () => {
  assert.equal(hasDraggedFiles({ types: ['Files'] }), true);
  assert.equal(hasDraggedFiles({ types: ['text/plain', 'text/uri-list'] }), false);
  assert.equal(hasDraggedFiles(null), false);
});

test('snapshotDroppedSources falls back to dataTransfer.files when items is empty', async () => {
  const file = new File(['hello'], 'demo.txt', { type: 'text/plain' });
  const snapshot = snapshotDroppedSources({
    types: ['Files'],
    items: [],
    files: [file],
  });

  assert.equal(snapshot.entries.length, 0);
  assert.equal(snapshot.files.length, 1);

  const dropped = await readDroppedFiles(snapshot, () => 'application/octet-stream');
  assert.equal(dropped.length, 1);
  assert.equal(dropped[0].name, 'demo.txt');
  assert.equal(dropped[0].size, 5);
  assert.equal(dropped[0].type, 'text/plain');
});

test('snapshotDroppedSources captures multiple entries synchronously before DataTransfer clears', async () => {
  const fileA = new File(['aaa'], 'a.txt', { type: 'text/plain' });
  const fileB = new File(['bbbb'], 'b.png', { type: '' });

  let cleared = false;
  const makeItem = (file: File) =>
    ({
      kind: 'file',
      webkitGetAsEntry: () =>
        cleared
          ? null
          : ({
              isFile: true,
              isDirectory: false,
              name: file.name,
              file: (resolve: (value: File) => void) => resolve(file),
            } as unknown as FileSystemFileEntry),
      getAsFile: () => (cleared ? null : file),
    }) as unknown as DataTransferItem;

  const snapshot = snapshotDroppedSources({
    types: ['Files'],
    items: [makeItem(fileA), makeItem(fileB)],
  });

  // Simulate the browser clearing DataTransfer immediately after the drop tick.
  cleared = true;

  const dropped = await readDroppedFiles(snapshot, (name) =>
    name.endsWith('.png') ? 'image/png' : 'application/octet-stream'
  );
  assert.deepEqual(
    dropped.map((file) => ({ name: file.name, size: file.size, type: file.type })),
    [
      { name: 'a.txt', size: 3, type: 'text/plain' },
      { name: 'b.png', size: 4, type: 'image/png' },
    ]
  );
});

test('readDroppedFiles reads multi-batch directory entries and skips dotfiles', async () => {
  const file1 = new File(['1'], 'one.txt', { type: 'text/plain' });
  const hidden = new File(['x'], '.DS_Store', { type: '' });
  const file2 = new File(['22'], 'two.txt', { type: 'text/plain' });

  const batches: FileSystemEntry[][] = [
    [
      {
        isFile: true,
        isDirectory: false,
        name: file1.name,
        file: (resolve: (value: File) => void) => resolve(file1),
      } as unknown as FileSystemFileEntry,
      {
        isFile: true,
        isDirectory: false,
        name: hidden.name,
        file: (resolve: (value: File) => void) => resolve(hidden),
      } as unknown as FileSystemFileEntry,
    ],
    [
      {
        isFile: true,
        isDirectory: false,
        name: file2.name,
        file: (resolve: (value: File) => void) => resolve(file2),
      } as unknown as FileSystemFileEntry,
    ],
    [],
  ];

  let batchIndex = 0;
  const dirEntry = {
    isFile: false,
    isDirectory: true,
    name: 'docs',
    createReader: () => ({
      readEntries: (resolve: (entries: FileSystemEntry[]) => void) => {
        resolve(batches[batchIndex++] ?? []);
      },
    }),
  } as unknown as FileSystemDirectoryEntry;

  const dropped = await readDroppedFiles({ entries: [dirEntry], files: [] }, () => 'text/plain');
  assert.deepEqual(
    dropped.map((file) => file.name),
    ['one.txt', 'two.txt']
  );
});

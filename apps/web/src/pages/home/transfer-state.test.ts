import assert from 'node:assert/strict';
import test from 'node:test';
import type { TransferSession } from '@zen-send/shared';
import { mergeRefreshedTransfers, upsertTransferSession } from './transfer-state';

function makeSession(
  id: string,
  createdAt: number,
  status: TransferSession['status'] = 'completed'
): TransferSession {
  return {
    id,
    userId: 'u1',
    sourceDeviceId: 'dev1',
    targetDeviceId: null,
    status,
    s3Bucket: '',
    s3Key: '',
    originalFileName: `${id}.txt`,
    totalSize: 10,
    chunkCount: 0,
    receivedChunks: 0,
    contentType: 'text/plain',
    ttlExpiresAt: 0,
    createdAt,
    items: [],
  };
}

test('upsertTransferSession appends new transfers in ascending order and marks isNew', () => {
  const existing = [makeSession('a', 100), makeSession('b', 200)];
  const { transfers, isNew } = upsertTransferSession(existing, makeSession('c', 300));

  assert.equal(isNew, true);
  assert.deepEqual(
    transfers.map((item) => item.id),
    ['a', 'b', 'c']
  );
});

test('upsertTransferSession replaces an existing optimistic session instead of dropping server data', () => {
  const optimistic = makeSession('sess-1', 200, 'pending');
  const serverSession = {
    ...makeSession('sess-1', 200, 'completed'),
    s3Key: 'uploads/sess-1',
  };

  const { transfers, isNew } = upsertTransferSession([optimistic], serverSession);

  assert.equal(isNew, false);
  assert.equal(transfers.length, 1);
  assert.equal(transfers[0].status, 'completed');
  assert.equal(transfers[0].s3Key, 'uploads/sess-1');
});

test('mergeRefreshedTransfers keeps older paginated items and active uploads while replacing latest page', () => {
  const current = [
    makeSession('old-1', 50),
    makeSession('existing', 200),
    makeSession('deleted-in-latest-window', 220),
    makeSession('upload-local', 250, 'pending'),
  ];
  const fetched = [makeSession('existing', 200), makeSession('remote-new', 260)];

  const mergedWithMore = mergeRefreshedTransfers(current, fetched, new Set(['upload-local']), true);

  assert.deepEqual(
    mergedWithMore.map((item) => item.id),
    ['old-1', 'existing', 'upload-local', 'remote-new']
  );

  const mergedAllFetched = mergeRefreshedTransfers(
    current,
    fetched,
    new Set(['upload-local']),
    false
  );

  assert.deepEqual(
    mergedAllFetched.map((item) => item.id),
    ['existing', 'upload-local', 'remote-new']
  );
});

test('mergeRefreshedTransfers keeps socket items newer than the fetched page', () => {
  const current = [
    makeSession('old-1', 50),
    makeSession('existing', 200),
    makeSession('socket-new', 400),
  ];
  const fetched = [makeSession('existing', 200), makeSession('remote-new', 260)];

  const merged = mergeRefreshedTransfers(current, fetched, new Set(), true);

  assert.deepEqual(
    merged.map((item) => item.id),
    ['old-1', 'existing', 'remote-new', 'socket-new']
  );
});

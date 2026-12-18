import type { TransferSession } from '@zen-send/shared';

function compareTransfersAscending(a: TransferSession, b: TransferSession): number {
  if (a.createdAt !== b.createdAt) {
    return a.createdAt - b.createdAt;
  }
  return a.id.localeCompare(b.id);
}

/**
 * Insert a new transfer session or replace an existing optimistic placeholder
 * with the authoritative server session. Keeps the list sorted ascending by
 * `createdAt` (oldest first, matching the server API and TransferList's reverse).
 */
export function upsertTransferSession(
  transfers: TransferSession[],
  session: TransferSession
): { transfers: TransferSession[]; isNew: boolean } {
  const existingIndex = transfers.findIndex((item) => item.id === session.id);
  if (existingIndex !== -1) {
    const next = transfers.slice();
    next[existingIndex] = session;
    return { transfers: next, isNew: false };
  }

  const next = [...transfers, session].sort(compareTransfersAscending);
  return { transfers: next, isNew: true };
}

/**
 * Merge freshly fetched latest transfers into the current list without losing
 * older paginated entries or active optimistic upload placeholders.
 */
export function mergeRefreshedTransfers(
  current: TransferSession[],
  fetched: TransferSession[],
  activeUploadIds: Set<string>,
  hasMore = false
): TransferSession[] {
  const byId = new Map<string, TransferSession>();

  let oldestFetchedCreatedAt = Number.POSITIVE_INFINITY;
  let newestFetchedCreatedAt = Number.NEGATIVE_INFINITY;
  for (const item of fetched) {
    if (item.createdAt < oldestFetchedCreatedAt) oldestFetchedCreatedAt = item.createdAt;
    if (item.createdAt > newestFetchedCreatedAt) newestFetchedCreatedAt = item.createdAt;
  }

  for (const item of current) {
    const isOlderPage = hasMore && item.createdAt < oldestFetchedCreatedAt;
    const isActiveUpload = activeUploadIds.has(item.id);
    // A socket event can land while this response is in flight. Keep anything
    // newer than the snapshot so the refresh does not wipe it.
    const isNewerThanFetch = fetched.length > 0 && item.createdAt > newestFetchedCreatedAt;
    if (isOlderPage || isActiveUpload || isNewerThanFetch) {
      byId.set(item.id, item);
    }
  }

  for (const item of fetched) {
    byId.set(item.id, item);
  }

  return Array.from(byId.values()).sort(compareTransfersAscending);
}

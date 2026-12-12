import { useCallback, useEffect, useRef, useState } from 'react';
import { observer, useService } from '@rabjs/react';
import { VList, type VListHandle } from 'virtua';
import { ChevronUp, FolderOpen, SearchX, Upload } from 'lucide-react';
import { HomeService } from '../../pages/home/home.service';
import { DeviceService } from '../../services/device.service';
import { SocketService } from '../../services/socket.service';
import { ToastService } from '../toast/toast.service';
import TransferItem from '../transfer-item';
import { PreviewModal } from '../preview-modal';
import { getDayGroupKey, getDayGroupLabel } from '../../lib/format-time-of-day';
import type { TransferSession } from '@zen-send/shared';

type TransferListRow =
  | { type: 'header'; key: string; label: string }
  | { type: 'item'; key: string; transfer: TransferSession };

interface TransferListProps {
  onPickFiles: () => void;
}

function buildTransferListRows(transfers: TransferSession[]): TransferListRow[] {
  const newestFirst = transfers.slice().reverse();
  const rows: TransferListRow[] = [];
  let lastDayKey = '';

  for (const transfer of newestFirst) {
    const dayKey = getDayGroupKey(transfer.createdAt);
    if (dayKey !== lastDayKey) {
      lastDayKey = dayKey;
      rows.push({
        type: 'header',
        key: `day-${dayKey}`,
        label: getDayGroupLabel(transfer.createdAt),
      });
    }
    rows.push({ type: 'item', key: transfer.id, transfer });
  }

  return rows;
}

function TransferListInner({ onPickFiles }: TransferListProps) {
  const homeService = useService(HomeService);
  const deviceService = useService(DeviceService);
  const socketService = useService(SocketService);
  const toastService = useService(ToastService);
  const vlistRef = useRef<VListHandle>(null);
  const [newTransferCount, setNewTransferCount] = useState(0);
  const atTopRef = useRef(true);

  useEffect(() => {
    deviceService.loadDevices();
  }, [deviceService]);

  useEffect(() => {
    const handleTransferNew = (data: unknown) => {
      const payload = data as { session?: TransferSession };
      const session = payload?.session;
      if (!session) return;

      const isNew = homeService.addTransfer(session);

      if (isNew && !atTopRef.current) {
        setNewTransferCount((count) => count + 1);
      }
    };

    const handleTransferComplete = (data: unknown) => {
      const { sessionId } = data as { sessionId: string };
      homeService.markTransferComplete(sessionId);
    };

    const handleSocketConnect = () => {
      void homeService.refreshTransfers();
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void homeService.refreshTransfers();
      }
    };

    socketService.onTransferNew(handleTransferNew);
    socketService.onTransferComplete(handleTransferComplete);
    socketService.onConnect(handleSocketConnect);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      socketService.offTransferNew(handleTransferNew);
      socketService.offTransferComplete(handleTransferComplete);
      socketService.offConnect(handleSocketConnect);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [socketService, homeService]);

  useEffect(() => {
    if (homeService.localSendVersion === 0) return;
    vlistRef.current?.scrollToIndex(0, { smooth: true });
    setNewTransferCount(0);
  }, [homeService.localSendVersion]);

  const scrollToTop = useCallback(() => {
    vlistRef.current?.scrollToIndex(0, { smooth: true });
    setNewTransferCount(0);
  }, []);

  const handleScroll = useCallback(
    (offset: number) => {
      const handle = vlistRef.current;
      if (!handle) return;

      const isAtTop = offset <= 1;
      atTopRef.current = isAtTop;
      if (isAtTop) setNewTransferCount(0);

      const isAtBottom = offset + handle.viewportSize >= handle.scrollSize - 1;
      if (isAtBottom && homeService.hasMore && !homeService.isLoadingOlder) {
        homeService.loadOlderTransfers();
      }
    },
    [homeService]
  );

  const handlePreview = useCallback(
    (transfer: TransferSession) => {
      homeService.setPreviewTransfer(transfer);
    },
    [homeService]
  );

  const handleDownload = useCallback(
    async (transfer: TransferSession) => {
      try {
        const apiService = homeService.apiService;
        const blob = await apiService.getTransferFile(transfer.id);
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = transfer.originalFileName || 'download';
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
        URL.revokeObjectURL(url);
      } catch (error) {
        console.error('Download failed:', error);
        toastService.show('下载失败，请重试', 'error');
      }
    },
    [homeService, toastService]
  );

  const handleDelete = useCallback(
    async (transfer: TransferSession) => {
      const confirmed = await toastService.confirm('确定要删除这条记录吗？');
      if (!confirmed) return;
      try {
        await homeService.apiService.deleteTransfer(transfer.id);
        homeService.loadTransfers();
      } catch (error) {
        console.error('Delete failed:', error);
        toastService.show('删除失败，请重试', 'error');
      }
    },
    [homeService, toastService]
  );

  if (homeService.isLoading && homeService.transfers.length === 0) {
    return (
      <div className="flex-1 space-y-2 px-5 pt-2 md:px-6" aria-label="正在加载传输记录">
        {[0, 1, 2].map((item) => (
          <div key={item} className="flex animate-pulse items-center gap-3 px-2 py-4">
            <div className="h-12 w-12 rounded-[13px] bg-[var(--bg-elevated)]" />
            <div className="flex-1">
              <div className="h-3 w-2/5 rounded-full bg-[var(--bg-elevated)]" />
              <div className="mt-2.5 h-2.5 w-1/4 rounded-full bg-[var(--bg-elevated)]" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  const transfers = homeService.filteredTransfers;

  if (transfers.length === 0) {
    const isFilterEmpty = homeService.filter !== 'all' || homeService.searchQuery.trim().length > 0;

    return (
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-8 md:px-6">
        {isFilterEmpty ? (
          <div className="flex min-h-[220px] flex-col items-center justify-center text-center">
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-[16px] bg-[var(--bg-elevated)] text-[var(--text-muted)]">
              <SearchX size={22} />
            </div>
            <p className="text-sm font-medium text-[var(--text-primary)]">没有符合条件的记录</p>
            <p className="mt-1.5 text-xs text-[var(--text-secondary)]">换个分类看看其他内容</p>
            <button
              type="button"
              onClick={() => {
                homeService.setTypeFilter('all');
                homeService.setSearchQuery('');
              }}
              className="mt-4 rounded-[10px] px-3 py-2 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-elevated)]"
            >
              查看全部记录
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={onPickFiles}
            className="group flex min-h-[230px] w-full flex-col items-center justify-center rounded-[20px] border border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface)]/35 px-6 text-center transition-[border-color,background-color] hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]"
          >
            <div className="relative mb-4 flex h-14 w-14 items-center justify-center rounded-[18px] bg-[var(--bg-elevated)] text-[var(--text-secondary)] transition-colors group-hover:bg-[var(--bg-surface)] group-hover:text-[var(--accent)]">
              <Upload size={24} strokeWidth={1.7} />
            </div>
            <span className="text-[15px] font-medium text-[var(--text-primary)]">
              把文件拖到这里
            </span>
            <span className="mt-1.5 text-xs leading-5 text-[var(--text-secondary)]">
              支持多文件和文件夹，传输记录会按天整理
            </span>
            <span className="mt-4 inline-flex h-9 items-center gap-2 rounded-[10px] bg-[var(--bg-surface)] px-3.5 text-xs font-medium text-[var(--text-primary)] shadow-[0_1px_3px_rgba(44,44,44,0.06)]">
              <FolderOpen size={15} />
              浏览文件
            </span>
          </button>
        )}
        <PreviewModal />
      </div>
    );
  }

  const rows = buildTransferListRows(transfers);

  return (
    <div className="relative min-h-0 flex-1 overflow-hidden">
      <VList ref={vlistRef} style={{ height: '100%' }} onScroll={handleScroll}>
        {rows.map((row, index) =>
          row.type === 'header' ? (
            <div
              key={row.key}
              className={`px-6 pb-2 text-[11px] text-[var(--text-muted)] ${
                index === 0 ? 'pt-1' : 'pt-5'
              }`}
            >
              <span className="shrink-0 font-medium">{row.label}</span>
            </div>
          ) : (
            <TransferItem
              key={row.key}
              transfer={row.transfer}
              onPreview={handlePreview}
              onDownload={handleDownload}
              onDelete={handleDelete}
            />
          )
        )}
        {homeService.isLoadingOlder && (
          <div className="py-5 text-center text-xs text-[var(--text-secondary)]">
            正在加载更早的记录…
          </div>
        )}
        <div className="h-5" />
      </VList>

      {newTransferCount > 0 && (
        <button
          type="button"
          className="absolute left-1/2 top-3 z-10 flex -translate-x-1/2 items-center gap-2 rounded-full bg-[var(--primary)] px-4 py-2 text-xs font-medium text-[var(--on-primary)] shadow-lg transition-transform hover:-translate-y-0.5"
          onClick={scrollToTop}
        >
          <ChevronUp size={15} />
          <span>{newTransferCount} 条新记录</span>
        </button>
      )}

      <PreviewModal />
    </div>
  );
}

export default observer(TransferListInner);

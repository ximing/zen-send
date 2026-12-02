import React, { useCallback, useEffect, useState } from 'react';
import { observer, useService, bindServices } from '@rabjs/react';
import { Download, FileText, LoaderCircle, X } from 'lucide-react';
import { HomeService } from '../../pages/home/home.service';
import { ApiService } from '../../services/api.service';
import { ToastService } from '../toast/toast.service';

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024).toFixed(1)} GB`;
}

const isImageType = (contentType?: string) => {
  if (!contentType) return false;
  return contentType.startsWith('image/');
};

const PreviewModal = observer(() => {
  const homeService = useService(HomeService);
  const apiService = useService(ApiService);
  const toastService = useService(ToastService);
  const transfer = homeService.previewTransfer;
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [imageLoadFailed, setImageLoadFailed] = useState(false);

  const firstItem = transfer?.items?.[0];
  const effectiveContentType = firstItem?.mimeType || transfer?.contentType;
  const isText = firstItem?.type === 'text';
  const isImage = isImageType(effectiveContentType);

  useEffect(() => {
    if (!transfer || !isImage) {
      setImageUrl(null);
      setImageLoadFailed(false);
      return;
    }

    let revoked = false;
    setImageLoadFailed(false);
    apiService
      .getTransferFile(transfer.id)
      .then((blob) => {
        if (revoked) return;
        setImageUrl((previousUrl) => {
          if (previousUrl) URL.revokeObjectURL(previousUrl);
          return URL.createObjectURL(blob);
        });
      })
      .catch(() => {
        if (!revoked) setImageLoadFailed(true);
      });

    return () => {
      revoked = true;
      setImageUrl((previousUrl) => {
        if (previousUrl) URL.revokeObjectURL(previousUrl);
        return null;
      });
    };
  }, [apiService, transfer?.id, isImage]);

  const handleClose = useCallback(() => {
    homeService.setPreviewTransfer(null);
  }, [homeService]);

  useEffect(() => {
    if (!transfer) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') handleClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [transfer, handleClose]);

  const handleBackdropClick = useCallback(
    (event: React.MouseEvent) => {
      if (event.currentTarget === event.target) handleClose();
    },
    [handleClose]
  );

  const handleDownload = useCallback(async () => {
    if (!transfer) return;
    try {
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
  }, [apiService, transfer, toastService]);

  if (!transfer) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[3px]"
      onClick={handleBackdropClick}
      role="presentation"
    >
      <div
        className="flex max-h-[86vh] w-full max-w-[640px] flex-col overflow-hidden rounded-[20px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-[0_28px_80px_-24px_rgba(0,0,0,0.38)]"
        role="dialog"
        aria-modal="true"
        aria-labelledby="transfer-preview-title"
      >
        <div className="flex shrink-0 items-center gap-3 border-b border-[var(--border-subtle)] px-5 py-4">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] bg-[var(--bg-elevated)] text-[var(--text-secondary)]">
            <FileText size={19} strokeWidth={1.7} />
          </div>
          <div className="min-w-0 flex-1">
            <h3
              id="transfer-preview-title"
              className="truncate text-[15px] font-medium text-[var(--text-primary)]"
            >
              {isText ? '文字消息' : transfer.originalFileName || '文件预览'}
            </h3>
            <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
              {formatSize(transfer.totalSize)}
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
            aria-label="关闭预览"
          >
            <X size={18} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          {isText ? (
            <div className="max-h-[52vh] overflow-y-auto rounded-[14px] bg-[var(--bg-primary)] p-5">
              <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-7 text-[var(--text-primary)]">
                {firstItem?.content}
              </pre>
            </div>
          ) : isImage && imageUrl ? (
            <div className="flex min-h-[240px] items-center justify-center rounded-[14px] bg-[var(--bg-primary)] p-4">
              <img
                src={imageUrl}
                alt={transfer.originalFileName}
                className="max-h-[52vh] max-w-full rounded-[10px] object-contain"
              />
            </div>
          ) : isImage && !imageLoadFailed ? (
            <div className="flex min-h-[260px] items-center justify-center rounded-[14px] bg-[var(--bg-primary)]">
              <LoaderCircle size={24} className="animate-spin text-[var(--text-secondary)]" />
            </div>
          ) : (
            <div className="flex min-h-[260px] flex-col items-center justify-center rounded-[14px] bg-[var(--bg-primary)] px-6 text-center">
              <FileText size={40} strokeWidth={1.4} className="mb-4 text-[var(--text-muted)]" />
              <p className="max-w-full truncate text-sm font-medium text-[var(--text-primary)]">
                {transfer.originalFileName}
              </p>
              <p className="mt-1.5 text-xs text-[var(--text-secondary)]">
                {imageLoadFailed ? '预览加载失败，可以下载后查看' : '此文件暂不支持在线预览'}
              </p>
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[var(--border-subtle)] px-5 py-4">
          <button
            type="button"
            onClick={handleClose}
            className="h-10 rounded-[11px] px-4 text-[13px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
          >
            关闭
          </button>
          <button
            type="button"
            onClick={handleDownload}
            className="inline-flex h-10 items-center justify-center gap-2 rounded-[11px] bg-[var(--primary)] px-4 text-[13px] font-medium text-[var(--on-primary)] transition-colors hover:bg-[var(--primary-hover)]"
          >
            <Download size={16} />
            下载
          </button>
        </div>
      </div>
    </div>
  );
});

export default bindServices(PreviewModal, []);
export { PreviewModal };

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { prepare, layout } from '@chenglou/pretext';
import { observer, useService } from '@rabjs/react';
import {
  Check,
  Copy,
  Download,
  File,
  Image,
  Link,
  MoreHorizontal,
  QrCode,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { ApiService } from '../../services/api.service';
import { HomeService } from '../../pages/home/home.service';
import { ToastService } from '../toast/toast.service';
import { QRCodeDialog } from '../qr-code-dialog';
import { formatTimeOfDay } from '../../lib/format-time-of-day';
import type { TransferSession } from '@zen-send/shared';

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

function formatBytePair(uploaded: number, total: number): string {
  const divisor =
    total < 1024
      ? 1
      : total < 1024 * 1024
        ? 1024
        : total < 1024 * 1024 * 1024
          ? 1024 * 1024
          : 1024 * 1024 * 1024;
  const unit =
    divisor === 1 ? 'B' : divisor === 1024 ? 'KB' : divisor === 1024 * 1024 ? 'MB' : 'GB';
  if (unit === 'B') return `${Math.round(uploaded)} / ${Math.round(total)} B`;
  return `${(uploaded / divisor).toFixed(1)} / ${(total / divisor).toFixed(1)} ${unit}`;
}

const isImageMimeType = (mimeType: string | null | undefined): boolean => {
  if (!mimeType) return false;
  return mimeType.startsWith('image/');
};

const iconButtonClass =
  'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[9px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]';

interface MoreAction {
  label: string;
  icon: ReactNode;
  onClick: () => void;
  danger?: boolean;
}

function MoreMenu({ actions, label }: { actions: MoreAction[]; label: string }) {
  const [isOpen, setIsOpen] = useState(false);
  const [menuStyle, setMenuStyle] = useState<{ top: number; left: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const updatePosition = useCallback(() => {
    const button = buttonRef.current;
    const menu = menuRef.current;
    if (!button) return;
    const rect = button.getBoundingClientRect();
    const menuWidth = menu?.offsetWidth ?? 160;
    const menuHeight = menu?.offsetHeight ?? actions.length * 36 + 12;
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUp = spaceBelow < menuHeight + 8 && rect.top > spaceBelow;
    const top = openUp ? Math.max(8, rect.top - menuHeight - 6) : rect.bottom + 6;
    const left = Math.min(Math.max(8, rect.right - menuWidth), window.innerWidth - menuWidth - 8);
    setMenuStyle({ top, left });
  }, [actions.length]);

  useLayoutEffect(() => {
    if (!isOpen) return;
    updatePosition();
  }, [isOpen, updatePosition]);

  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (buttonRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setIsOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsOpen(false);
    };
    const handleScroll = () => {
      if (!buttonRef.current) {
        setIsOpen(false);
        return;
      }
      updatePosition();
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [isOpen, updatePosition]);

  return (
    <div className="relative shrink-0">
      <button
        ref={buttonRef}
        type="button"
        className={iconButtonClass}
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        onClick={() => {
          if (isOpen) {
            setIsOpen(false);
            return;
          }
          updatePosition();
          setIsOpen(true);
        }}
      >
        <MoreHorizontal size={17} />
      </button>

      {isOpen &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            style={{ top: menuStyle?.top ?? -9999, left: menuStyle?.left ?? 0 }}
            className="fixed z-[220] w-40 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1.5 shadow-[0_16px_40px_-16px_rgba(0,0,0,0.3)]"
          >
            {actions.map((action) => (
              <button
                key={action.label}
                type="button"
                role="menuitem"
                className={`flex h-9 w-full items-center gap-2.5 rounded-[8px] px-2.5 text-left text-xs transition-colors ${
                  action.danger
                    ? 'text-[var(--color-error)] hover:bg-[var(--bg-elevated)]'
                    : 'text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
                }`}
                onClick={() => {
                  setIsOpen(false);
                  action.onClick();
                }}
              >
                {action.icon}
                {action.label}
              </button>
            ))}
          </div>,
          document.body
        )}
    </div>
  );
}

function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text);
  }
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  const ok = document.execCommand('copy');
  document.body.removeChild(textarea);
  if (!ok) return Promise.reject(new Error('copy failed'));
  return Promise.resolve();
}

function copyTextFromPromise(getText: () => Promise<string>): Promise<void> {
  if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
    try {
      const blobPromise = getText().then((text) => new Blob([text], { type: 'text/plain' }));
      return navigator.clipboard
        .write([new ClipboardItem({ 'text/plain': blobPromise })])
        .catch(() => getText().then((text) => copyText(text)));
    } catch {
      return getText().then((text) => copyText(text));
    }
  }
  return getText().then((text) => copyText(text));
}

interface TransferItemProps {
  transfer: TransferSession;
  onPreview: (transfer: TransferSession) => void;
  onDownload: (transfer: TransferSession) => void;
  onDelete: (transfer: TransferSession) => void;
}

function TransferItemInner({ transfer, onPreview, onDownload, onDelete }: TransferItemProps) {
  const apiService = useService(ApiService);
  const homeService = useService(HomeService);
  const toastService = useService(ToastService);
  const [thumbnailUrl, setThumbnailUrl] = useState<string | null>(null);
  const [isExpanded, setIsExpanded] = useState(false);
  const [isOverflow, setIsOverflow] = useState(false);
  const [copied, setCopied] = useState(false);
  const [qrDialogOpen, setQrDialogOpen] = useState(false);
  const [qrCodeUrl, setQrCodeUrl] = useState('');
  const contentAreaRef = useRef<HTMLDivElement>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const firstItem = transfer.items?.[0];
  const isText = firstItem?.type === 'text';
  const isImage = !isText && isImageMimeType(firstItem?.mimeType);
  const name = transfer.originalFileName || firstItem?.name || '文件';
  const size = firstItem?.size
    ? formatSize(firstItem.size)
    : transfer.totalSize
      ? formatSize(transfer.totalSize)
      : '';
  const absoluteTime = formatTimeOfDay(transfer.createdAt);

  const uploadingFile = homeService.uploadingFiles.find(
    (file) => file.id === transfer.id || file.sessionId === transfer.id
  );
  const isUploading = uploadingFile?.status === 'pending' || uploadingFile?.status === 'uploading';
  const isFailed = uploadingFile?.status === 'failed';

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!isImage || !firstItem?.id || isUploading || isFailed) {
      setThumbnailUrl(null);
      return;
    }

    let revoked = false;

    if (firstItem.storageType === 's3') {
      apiService
        .getTransferDownloadUrl(transfer.id)
        .then((url) => {
          if (!revoked) setThumbnailUrl(url);
        })
        .catch(() => {
          if (!revoked) setThumbnailUrl(null);
        });
    } else if (firstItem.storageType === 'db' && firstItem.content) {
      if (firstItem.content.startsWith('data:image') || firstItem.content.startsWith('http')) {
        setThumbnailUrl(firstItem.content);
      }
    }

    return () => {
      revoked = true;
    };
  }, [isImage, firstItem, transfer.id, apiService, isUploading, isFailed]);

  useEffect(() => {
    if (!isText || !firstItem?.content || isExpanded || !contentAreaRef.current) return;

    const element = contentAreaRef.current;
    const computed = window.getComputedStyle(element);
    const font = `${computed.fontWeight} ${computed.fontSize} ${computed.fontFamily}`;
    const lineHeight =
      computed.lineHeight === 'normal'
        ? parseFloat(computed.fontSize) * 1.2
        : parseFloat(computed.lineHeight);

    const prepared = prepare(firstItem.content, font);
    const { lineCount } = layout(prepared, element.clientWidth, lineHeight);
    setIsOverflow(lineCount > 3);

    const resizeObserver = new ResizeObserver(() => {
      if (!contentAreaRef.current) return;
      const { lineCount: nextCount } = layout(
        prepared,
        contentAreaRef.current.clientWidth,
        lineHeight
      );
      setIsOverflow(nextCount > 3);
    });
    resizeObserver.observe(element);
    return () => resizeObserver.disconnect();
  }, [isText, firstItem?.content, isExpanded]);

  const handleCopyText = async () => {
    if (!firstItem?.content) return;
    try {
      await navigator.clipboard.writeText(firstItem.content);
      setCopied(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopied(false), 1600);
      toastService.show('已复制到剪贴板', 'success');
    } catch {
      toastService.show('复制失败，请重试', 'error');
    }
  };

  const handleCopyLink = () => {
    if (firstItem?.storageType !== 's3') return;
    copyTextFromPromise(() =>
      apiService.getTransferExternalLink(transfer.id).then((result) => result.url)
    )
      .then(() => toastService.show('链接已复制', 'success'))
      .catch(() => toastService.show('复制链接失败', 'error'));
  };

  const handleQrCode = async () => {
    try {
      if (firstItem?.storageType === 's3') {
        const { url } = await apiService.getTransferExternalLink(transfer.id);
        setQrCodeUrl(url);
      } else {
        const url = await apiService.getTransferDownloadUrl(transfer.id);
        setQrCodeUrl(url);
      }
      setQrDialogOpen(true);
    } catch {
      toastService.show('生成二维码失败', 'error');
    }
  };

  if (isText) {
    return (
      <>
        <article className="group relative mx-3 mb-2 rounded-[14px] border border-[var(--border-subtle)]/55 bg-[var(--bg-surface)]/70 px-4 py-3.5 transition-[background-color,border-color,box-shadow] hover:border-[var(--border-subtle)] hover:bg-[var(--bg-surface)] hover:shadow-[0_4px_18px_-14px_rgba(44,44,44,0.22)]">
          <button
            type="button"
            onClick={() => onPreview(transfer)}
            className="block w-full rounded-md text-left"
            aria-label="预览文字"
          >
            <div
              ref={contentAreaRef}
              className={`whitespace-pre-wrap break-words text-[14px] leading-[1.7] text-[var(--text-primary)] ${
                !isExpanded ? 'line-clamp-3' : ''
              }`}
            >
              {firstItem?.content || '文字'}
            </div>
          </button>

          {isOverflow && (
            <button
              type="button"
              onClick={() => setIsExpanded((expanded) => !expanded)}
              className="mt-1.5 rounded text-xs font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
            >
              {isExpanded ? '收起内容' : '展开全部'}
            </button>
          )}

          <div className="mt-3 flex items-center justify-between border-t border-[var(--border-subtle)]/70 pt-2">
            <time className="text-[11px] text-[var(--text-muted)]">{absoluteTime}</time>
            <div className="flex items-center gap-1">
              <button
                type="button"
                title="复制文字"
                onClick={handleCopyText}
                className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-[9px] px-2.5 text-xs transition-colors ${
                  copied
                    ? 'text-[var(--accent)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]'
                }`}
              >
                {copied ? <Check size={14} /> : <Copy size={14} />}
                {copied ? '已复制' : '复制'}
              </button>
              <MoreMenu
                label="文字记录更多操作"
                actions={[
                  { label: '生成二维码', icon: <QrCode size={15} />, onClick: handleQrCode },
                  {
                    label: '删除记录',
                    icon: <Trash2 size={15} />,
                    onClick: () => onDelete(transfer),
                    danger: true,
                  },
                ]}
              />
            </div>
          </div>
        </article>
        <QRCodeDialog url={qrCodeUrl} open={qrDialogOpen} onClose={() => setQrDialogOpen(false)} />
      </>
    );
  }

  const thumbnail = (
    <div className="relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-[13px] border border-[var(--border-subtle)]/50 bg-[var(--bg-elevated)] text-[var(--text-secondary)]">
      {isImage && thumbnailUrl ? (
        <img src={thumbnailUrl} alt="" draggable={false} className="h-full w-full object-cover" />
      ) : isImage ? (
        <Image size={21} strokeWidth={1.7} />
      ) : (
        <File size={21} strokeWidth={1.7} />
      )}
      {isUploading && uploadingFile && (
        <span className="absolute inset-0 flex items-center justify-center bg-[color-mix(in_srgb,var(--primary)_45%,transparent)] text-[11px] font-semibold tabular-nums text-white">
          {Math.round(uploadingFile.progress)}%
        </span>
      )}
    </div>
  );

  return (
    <>
      <article className="group relative mx-3 mb-1.5 flex items-center gap-2 rounded-[14px] border border-transparent bg-[var(--bg-surface)]/40 px-3 py-3 transition-[background-color,border-color,box-shadow] hover:border-[var(--border-subtle)]/80 hover:bg-[var(--bg-surface)] hover:shadow-[0_4px_18px_-14px_rgba(44,44,44,0.2)]">
        <button
          type="button"
          disabled={isUploading || isFailed}
          onClick={() => onPreview(transfer)}
          className="flex min-w-0 flex-1 items-center gap-3 rounded-[10px] text-left disabled:cursor-default"
          aria-label={`预览文件 ${name}`}
        >
          {thumbnail}
          <div className="min-w-0 flex-1">
            <div className="truncate text-[14px] font-medium text-[var(--text-primary)]">
              {name}
            </div>
            {isUploading && uploadingFile ? (
              <div className="mt-1.5">
                <div className="flex items-center justify-between gap-3 text-[11px] tabular-nums">
                  <span className="text-[var(--text-secondary)]">
                    {uploadingFile.status === 'pending' ? '等待上传' : '正在上传'}
                  </span>
                  <span className="text-[var(--text-secondary)]">
                    {formatBytePair(uploadingFile.uploadedBytes ?? 0, uploadingFile.size)}
                    {uploadingFile.speed ? ` · ${formatSize(uploadingFile.speed)}/s` : ''}
                  </span>
                </div>
                <div className="mt-2 h-1 overflow-hidden rounded-full bg-[var(--bg-elevated)]">
                  <div
                    className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-300"
                    style={{ width: `${uploadingFile.progress}%` }}
                  />
                </div>
              </div>
            ) : isFailed ? (
              <div
                className="mt-1 truncate text-[11px] text-[var(--color-error)]"
                title={uploadingFile?.error}
              >
                上传失败{size ? ` · ${size}` : ''}
              </div>
            ) : (
              <div className="mt-1 flex items-center gap-1.5 text-[11px] tabular-nums text-[var(--text-secondary)]">
                {size && <span>{size}</span>}
                {size && <span className="text-[var(--text-muted)]">·</span>}
                <time>{absoluteTime}</time>
              </div>
            )}
          </div>
        </button>

        <div className="flex shrink-0 items-center gap-1">
          {isUploading && uploadingFile ? (
            <button
              type="button"
              title="取消上传"
              aria-label="取消上传"
              onClick={() => homeService.cancelUpload(uploadingFile.id)}
              className={iconButtonClass}
            >
              <X size={16} />
            </button>
          ) : isFailed && uploadingFile ? (
            <>
              <button
                type="button"
                onClick={() => homeService.retryUpload(uploadingFile.id)}
                className="inline-flex h-8 items-center gap-1.5 rounded-[9px] px-2.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-elevated)]"
              >
                <RotateCcw size={14} />
                重试
              </button>
              <button
                type="button"
                title="删除失败记录"
                aria-label="删除失败记录"
                onClick={() => homeService.discardFailedUpload(uploadingFile.id)}
                className={`${iconButtonClass} hover:text-[var(--color-error)]`}
              >
                <Trash2 size={15} />
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                title="下载文件"
                aria-label={`下载文件 ${name}`}
                onClick={() => onDownload(transfer)}
                className={iconButtonClass}
              >
                <Download size={16} />
              </button>
              <MoreMenu
                label="文件记录更多操作"
                actions={[
                  ...(firstItem?.storageType === 's3'
                    ? [
                        {
                          label: '复制下载链接',
                          icon: <Link size={15} />,
                          onClick: handleCopyLink,
                        },
                      ]
                    : []),
                  { label: '生成二维码', icon: <QrCode size={15} />, onClick: handleQrCode },
                  {
                    label: '删除记录',
                    icon: <Trash2 size={15} />,
                    onClick: () => onDelete(transfer),
                    danger: true,
                  },
                ]}
              />
            </>
          )}
        </div>
      </article>

      <QRCodeDialog url={qrCodeUrl} open={qrDialogOpen} onClose={() => setQrDialogOpen(false)} />
    </>
  );
}

export default observer(TransferItemInner);

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { observer, useService } from '@rabjs/react';
import { ArrowUp, LoaderCircle, Paperclip } from 'lucide-react';
import { HomeService } from '../../pages/home/home.service';
import { ToastService } from '../toast/toast.service';

interface TextInputBarProps {
  onPickFiles: () => void;
}

export const TextInputBar = observer(function TextInputBar({ onPickFiles }: TextInputBarProps) {
  const homeService = useService(HomeService);
  const toastService = useService(ToastService);
  const [text, setText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(textarea.scrollHeight, 144)}px`;
  }, [text]);

  const handleSendText = useCallback(async () => {
    const trimmedText = text.trim();
    if (!trimmedText || isSending) return;

    setIsSending(true);
    try {
      await homeService.sendText(trimmedText);
      setText('');
    } catch (error) {
      console.error('Failed to send text:', error);
      toastService.show('发送失败，请重试', 'error');
    } finally {
      setIsSending(false);
    }
  }, [text, homeService, isSending, toastService]);

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (
        event.key === 'Enter' &&
        !event.shiftKey &&
        !event.nativeEvent.isComposing &&
        !isSending
      ) {
        event.preventDefault();
        handleSendText();
      }
    },
    [handleSendText, isSending]
  );

  const canSend = text.trim().length > 0 && !isSending;

  return (
    <div className="rounded-[18px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 shadow-[0_10px_36px_-24px_rgba(44,44,44,0.28)] transition-[border-color,box-shadow] focus-within:border-[var(--accent)] focus-within:ring-2 focus-within:ring-[var(--accent-soft)] focus-within:shadow-[0_12px_40px_-24px_rgba(44,44,44,0.36)]">
      <textarea
        ref={textareaRef}
        rows={1}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={handleKeyDown}
        placeholder="输入要发送的文字…"
        aria-label="输入要发送的文字"
        style={{ outline: 'none' }}
        className="max-h-36 min-h-[48px] w-full resize-none overflow-y-auto border-none bg-transparent px-2 py-2 text-[15px] leading-6 text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
      />

      <div className="mt-1 flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={onPickFiles}
            title="选择文件"
            className="inline-flex h-9 shrink-0 items-center gap-2 rounded-[10px] px-2.5 text-[13px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
          >
            <Paperclip size={17} />
            <span>添加文件</span>
          </button>
          <span className="hidden truncate text-[11px] text-[var(--text-muted)] sm:inline">
            也可以拖放到页面任意位置
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-3">
          <span className="hidden text-[11px] text-[var(--text-muted)] md:inline">
            Enter 发送 · Shift + Enter 换行
          </span>
          <button
            type="button"
            onClick={handleSendText}
            disabled={!canSend}
            className={`inline-flex h-10 items-center justify-center gap-2 rounded-[11px] px-4 text-[13px] font-medium transition-all ${
              canSend
                ? 'bg-[var(--primary)] text-[var(--on-primary)] hover:bg-[var(--primary-hover)] active:scale-[0.98]'
                : 'cursor-not-allowed bg-[var(--bg-elevated)] text-[var(--text-muted)]'
            }`}
          >
            {isSending ? (
              <LoaderCircle size={15} className="animate-spin" />
            ) : (
              <ArrowUp size={15} strokeWidth={2.2} />
            )}
            {isSending ? '发送中' : '发送'}
          </button>
        </div>
      </div>
    </div>
  );
});

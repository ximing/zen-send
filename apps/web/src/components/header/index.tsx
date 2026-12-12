import { observer, useService } from '@rabjs/react';
import { useLocation } from 'react-router-dom';
import { Menu, Search, Download } from 'lucide-react';
import { SocketService } from '../../services/socket.service';
import BrandLogo from '../brand-logo';

interface HeaderProps {
  onMenuPress?: () => void;
  onSearchPress: () => void;
  onDownloadPress?: () => void;
}

function HeaderInner({ onMenuPress, onSearchPress, onDownloadPress }: HeaderProps) {
  const socketService = useService(SocketService);
  const location = useLocation();
  const pageTitle = location.pathname === '/search' ? '搜索' : '文件传输';

  return (
    <header className="relative flex h-16 shrink-0 items-center justify-between border-b border-[var(--border-subtle)]/70 bg-[var(--bg-surface)] px-4">
      <div className="flex items-center gap-2">
        {onMenuPress ? (
          <button
            type="button"
            onClick={onMenuPress}
            className="flex h-10 w-10 items-center justify-center rounded-[10px] text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-elevated)]"
            aria-label="打开菜单"
          >
            <Menu size={22} />
          </button>
        ) : (
          <div>
            <div className="text-sm font-medium text-[var(--text-primary)]">{pageTitle}</div>
            <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  socketService.isConnected
                    ? 'bg-[var(--color-success)]'
                    : 'bg-[var(--color-error)]'
                }`}
              />
              {socketService.isConnected ? '已连接' : '未连接'}
            </div>
          </div>
        )}
      </div>

      {onMenuPress && (
        <div className="absolute left-1/2 flex -translate-x-1/2 items-center gap-2">
          <BrandLogo size={28} className="shrink-0" />
          <span className="text-[15px] font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
            Zen Send
          </span>
        </div>
      )}

      <div className="flex items-center gap-1">
        {onDownloadPress && (
          <button
            type="button"
            onClick={onDownloadPress}
            className="flex h-10 w-10 items-center justify-center rounded-[10px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
            aria-label="下载记录"
            title="下载记录"
          >
            <Download size={19} />
          </button>
        )}
        <button
          type="button"
          onClick={onSearchPress}
          className="flex h-10 w-10 items-center justify-center rounded-[10px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
          aria-label="搜索"
          title="搜索"
        >
          <Search size={19} />
        </button>
      </div>
    </header>
  );
}

export default observer(HeaderInner);

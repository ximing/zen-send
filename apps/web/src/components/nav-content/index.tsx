import { observer, useService } from '@rabjs/react';
import { useNavigate, useLocation } from 'react-router-dom';
import {
  ArrowLeftRight,
  Sun,
  Moon,
  LogOut,
  Settings,
  Notebook,
  Plus,
  Trash2,
  Search,
  ChevronDown,
  X,
} from 'lucide-react';
import { AuthService } from '../../services/auth.service';
import BrandLogo from '../brand-logo';
import { ThemeService } from '../../services/theme.service';
import { NoteService } from '../../services/note.service';
import { NoteSearchService } from '../../services/note-search.service';
import { ToastService } from '../toast/toast.service';
import { searchShortcutLabel } from '../note-search-dialog';

interface NavContentProps {
  onNavigate?: () => void;
}

function NavContentInner({ onNavigate }: NavContentProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const authService = useService(AuthService);
  const themeService = useService(ThemeService);
  const noteService = useService(NoteService);
  const noteSearch = useService(NoteSearchService);
  const toastService = useService(ToastService);

  const user = authService.user;
  const isHome = location.pathname === '/';
  const isNotes = location.pathname.startsWith('/notes');
  const isSettings = location.pathname === '/settings';
  const displayName = user?.nickname || user?.email?.split('@')[0] || '用户';

  const handleHome = () => {
    navigate('/');
    onNavigate?.();
  };

  const handleThemeToggle = () => {
    themeService.toggleTheme();
    onNavigate?.();
  };

  const handleSettings = () => {
    navigate('/settings');
    onNavigate?.();
  };

  const handleLogout = async () => {
    await authService.logout();
    onNavigate?.();
    navigate('/login');
  };

  const handleCreateNote = async () => {
    await noteService.createNote();
    if (noteService.currentNoteId) {
      navigate(`/notes/${noteService.currentNoteId}`);
      onNavigate?.();
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <div className="flex h-16 shrink-0 items-center justify-between px-4">
        <button
          type="button"
          onClick={handleHome}
          className="flex items-center gap-2.5 rounded-lg text-left"
          aria-label="返回文件传输"
        >
          <BrandLogo size={32} className="shrink-0" />
          <span className="text-[16px] font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
            Zen Send
          </span>
        </button>
        {onNavigate && (
          <button
            type="button"
            onClick={onNavigate}
            className="flex h-9 w-9 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
            aria-label="关闭菜单"
          >
            <X size={18} />
          </button>
        )}
      </div>

      <div className="shrink-0 px-3 pb-2">
        <button
          type="button"
          onClick={handleHome}
          aria-current={isHome ? 'page' : undefined}
          className={`relative flex h-11 w-full items-center gap-3 rounded-[10px] px-3 text-sm font-medium transition-colors ${
            isHome
              ? 'bg-[var(--bg-surface)] text-[var(--text-primary)]'
              : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]/65 hover:text-[var(--text-primary)]'
          }`}
        >
          {isHome && (
            <span className="absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r-full bg-[var(--accent)]" />
          )}
          <ArrowLeftRight size={18} className={isHome ? 'text-[var(--accent)]' : ''} />
          <span>文件传输</span>
        </button>

        <div className="mt-1 flex items-center gap-1">
          <button
            type="button"
            onClick={() => noteService.toggleNoteList()}
            aria-expanded={noteService.noteListExpanded}
            aria-current={isNotes ? 'page' : undefined}
            className={`relative flex h-11 min-w-0 flex-1 items-center gap-3 rounded-[10px] px-3 text-sm font-medium transition-colors ${
              isNotes
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)]'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]/65 hover:text-[var(--text-primary)]'
            }`}
          >
            {isNotes && (
              <span className="absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r-full bg-[var(--accent)]" />
            )}
            <Notebook size={18} className={isNotes ? 'text-[var(--accent)]' : ''} />
            <span>笔记</span>
            <ChevronDown
              size={14}
              className={`ml-auto text-[var(--text-muted)] transition-transform duration-200 ${
                noteService.noteListExpanded ? '' : '-rotate-90'
              }`}
            />
          </button>
          <button
            type="button"
            onClick={handleCreateNote}
            className="flex h-9 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
            aria-label="新建笔记"
            title="新建笔记"
          >
            <Plus size={17} />
          </button>
        </div>
      </div>

      {noteService.noteListExpanded ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="shrink-0 px-3 pb-2">
            <button
              type="button"
              onClick={() => {
                noteSearch.openPalette();
                onNavigate?.();
              }}
              className="flex h-9 w-full items-center gap-2 rounded-[9px] border border-[var(--border-subtle)]/75 bg-[var(--bg-surface)]/75 px-3 text-[13px] text-[var(--text-muted)] transition-colors hover:border-[var(--border-subtle)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-secondary)]"
            >
              <Search size={14} className="shrink-0" />
              <span className="flex-1 truncate text-left">搜索笔记</span>
              <kbd className="inline-flex h-[19px] items-center rounded-[5px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 font-sans text-[10px] font-medium leading-none text-[var(--text-muted)]">
                {searchShortcutLabel()}
              </kbd>
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
            <div className="ml-[18px] border-l border-[var(--border-subtle)] pl-2">
              {noteService.notes.length === 0 && (
                <p className="px-3 py-2 text-xs leading-5 text-[var(--text-muted)]">
                  还没有笔记，点击上方 + 创建
                </p>
              )}
              {noteService.notes.map((note) => {
                const isCurrent = location.pathname === `/notes/${note.id}`;
                return (
                  <div
                    key={note.id}
                    className={`group relative mb-0.5 flex h-9 items-center rounded-lg transition-colors ${
                      isCurrent ? 'bg-[var(--bg-surface)]' : 'hover:bg-[var(--bg-surface)]/65'
                    }`}
                  >
                    {isCurrent && (
                      <span className="absolute -left-[9px] top-1/2 h-1.5 w-1.5 -translate-y-1/2 rounded-full bg-[var(--accent)]" />
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        navigate(`/notes/${note.id}`);
                        onNavigate?.();
                      }}
                      aria-current={isCurrent ? 'page' : undefined}
                      className={`h-full min-w-0 flex-1 truncate px-2.5 text-left text-[13px] ${
                        isCurrent
                          ? 'font-medium text-[var(--text-primary)]'
                          : 'text-[var(--text-secondary)] group-hover:text-[var(--text-primary)]'
                      }`}
                      title={note.title}
                    >
                      {note.title}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const confirmed = await toastService.confirm('确定删除该笔记？');
                        if (confirmed) {
                          await noteService.deleteNote(note.id);
                          if (location.pathname === `/notes/${note.id}`) {
                            navigate('/notes');
                          }
                        }
                      }}
                      className="mr-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] opacity-0 transition-opacity hover:bg-[var(--bg-elevated)] hover:text-[var(--color-error)] focus:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100"
                      aria-label={`删除笔记 ${note.title}`}
                      title="删除笔记"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ) : (
        <div className="min-h-0 flex-1" />
      )}

      <div className="shrink-0 p-3 pt-2">
        <div className="rounded-[14px] border border-[var(--border-subtle)]/70 bg-[var(--bg-surface)] p-2 shadow-[0_1px_2px_rgba(44,44,44,0.04)]">
          <div className="flex min-w-0 items-center gap-3 px-2 py-2">
            {user?.avatarUrl ? (
              <img
                src={user.avatarUrl}
                alt=""
                className="h-9 w-9 shrink-0 rounded-full object-cover ring-2 ring-[var(--accent-soft)]"
              />
            ) : (
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-sm font-semibold text-[var(--accent)]">
                {displayName.charAt(0).toUpperCase()}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-medium text-[var(--text-primary)]">
                {displayName}
              </div>
              <div
                className="mt-0.5 truncate text-[11px] text-[var(--text-secondary)]"
                title={user?.email}
              >
                {user?.email || '本地用户'}
              </div>
            </div>
          </div>

          <div className="mt-1 grid grid-cols-3 gap-1 border-t border-[var(--border-subtle)] pt-2">
            <button
              type="button"
              onClick={handleThemeToggle}
              className="flex h-12 flex-col items-center justify-center gap-1 rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
              aria-label={
                themeService.resolvedTheme === 'dark' ? '切换到浅色模式' : '切换到深色模式'
              }
              title={themeService.resolvedTheme === 'dark' ? '切换到浅色模式' : '切换到深色模式'}
            >
              {themeService.resolvedTheme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
              <span className="text-[11px]">
                {themeService.resolvedTheme === 'dark' ? '浅色' : '深色'}
              </span>
            </button>
            <button
              type="button"
              onClick={handleSettings}
              aria-current={isSettings ? 'page' : undefined}
              className={`flex h-12 flex-col items-center justify-center gap-1 rounded-lg transition-colors ${
                isSettings
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Settings size={17} />
              <span className="text-[11px]">设置</span>
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="flex h-12 flex-col items-center justify-center gap-1 rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[color-mix(in_srgb,var(--color-error)_10%,transparent)] hover:text-[var(--color-error)]"
            >
              <LogOut size={17} />
              <span className="text-[11px]">退出</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default observer(NavContentInner);

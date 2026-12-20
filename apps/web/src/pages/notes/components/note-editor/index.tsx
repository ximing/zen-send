import { useEffect, useRef, useState } from 'react';
import { observer, useService } from '@rabjs/react';
import { EditorView, keymap } from '@codemirror/view';
import { EditorState, Prec } from '@codemirror/state';
import { ChevronLeft, ChevronDown, Share2 } from 'lucide-react';
import ShareDialog from '../share-dialog/share-dialog';
import { NoteService } from '../../../../services/note.service';
import { NoteSearchService } from '../../../../services/note-search.service';
import { NoteCollabService } from '../../../../services/note-collab.service';
import { revealMatch } from './jump-to-match';
import { hasLocalContentEdit, resolveAutoTitle } from './title-save';
import { AuthService } from '../../../../services/auth.service';
import { ToastService } from '../../../../components/toast/toast.service';
import { useTheme } from '../../../../theme/theme-provider';
import {
  createEditorExtensions,
  createEditorTheme,
  themeCompartment,
  highlightCompartment,
  darkHighlight,
  lightHighlight,
  createCollabExtensions,
} from './editor-setup';
import { syntaxHighlighting } from '@codemirror/language';
import { hashToColor } from './collab-colors';
import { blockState, getActiveBlock } from './block-state';
import {
  blockKeymap,
  getLanguageList,
  changeBlockLanguage,
  emptyBlockSelected,
} from './block-commands';
import {
  blockDecorations,
  blockChangeFilter,
  blockAtomicRanges,
  preventSelectionBeforeFirstBlock,
  copiedHighlightState,
  copiedHighlightPlugin,
  updateCreatedOnEmptyBlock,
} from './block-decoration';
import { blockLayer } from './block-layer';
import { blockLineNumbers } from './block-line-numbers';
import { useIsWide } from '../../../../hooks/use-is-wide';
import { useNavigate } from 'react-router-dom';

interface NoteEditorProps {
  onBack?: () => void;
}

function NoteEditorInner({ onBack }: NoteEditorProps) {
  const editorRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const noteService = useService(NoteService);
  const noteSearch = useService(NoteSearchService);
  const noteCollabService = useService(NoteCollabService);
  const authService = useService(AuthService);
  const toastService = useService(ToastService);
  const { resolvedTheme } = useTheme();
  const isWide = useIsWide();
  const navigate = useNavigate();

  const [activeBlock, setActiveBlock] = useState<{ language: string } | null>(null);
  const [langDropdownOpen, setLangDropdownOpen] = useState(false);
  const [shareDialogOpen, setShareDialogOpen] = useState(false);
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const prevActiveBlockRef = useRef<{ language: string } | null>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setIsEditingTitle(false);
    setLangDropdownOpen(false);
  }, [noteService.currentNoteId]);

  useEffect(() => {
    if (!editorRef.current || !noteService.currentNote) return;

    const noteId = noteService.currentNote.id;
    let titleSaveTimeout: ReturnType<typeof setTimeout> | null = null;
    let sessionSynced = false;
    const userName = authService.user?.nickname ?? authService.user?.email ?? 'Anonymous';
    const userColor = hashToColor(authService.user?.id ?? '');
    const { ytext, awareness, waitForSync } = noteCollabService.joinNote(
      noteId,
      userName,
      userColor
    );

    let titleSaveView: EditorView | null = null;
    const flushTitleSave = () => {
      if (!titleSaveTimeout) return;
      clearTimeout(titleSaveTimeout);
      titleSaveTimeout = null;

      // A local edit made before the initial sync is already persisted by Yjs.
      // Only name untitled notes; never overwrite an existing custom title on edit or switch.
      if (!sessionSynced || !titleSaveView) return;
      const docText = titleSaveView.state.doc.toString();
      const currentTitle =
        noteService.currentNote?.id === noteId
          ? noteService.currentNote.title
          : noteService.notes.find((note) => note.id === noteId)?.title;
      const nextTitle = resolveAutoTitle({
        currentTitle,
        docText,
        isManuallyEdited: !noteService.shouldAutoExtractTitle(noteId),
      });
      if (!nextTitle) return;
      noteService.saveTitle(noteId, nextTitle);
    };
    noteService._saveNowFn = flushTitleSave;

    // Yjs 同步可能晚于 waitForSync，空文档上取走 pending 会把跳转丢掉。
    let jumped = false;
    const maybeReveal = (view: EditorView): boolean => {
      if (jumped || view.state.doc.length === 0) return false;
      if (noteSearch.pendingNoteId !== noteId || !noteSearch.pendingQuery) return false;
      const doc = view.state.doc.toString();
      const query = noteSearch.pendingQuery;
      const start = noteSearch.pendingStart;
      const end = noteSearch.pendingEnd;
      const needle = query.toLowerCase();
      const offsetHit =
        start != null &&
        end != null &&
        end <= doc.length &&
        end > start &&
        doc.slice(start, end).toLowerCase() === needle;
      const hasOffset = start != null && end != null;
      // 正文命中要等这段文字进文档再取走 pending，避免 Yjs 还在灌内容时跳空。
      if (hasOffset && !offsetHit && !doc.toLowerCase().includes(needle)) return false;
      const pending = noteSearch.takePending(noteId);
      if (!pending) return false;
      jumped = true;
      const reveal = (frame: number) => {
        if (viewRef.current !== view) return;
        revealMatch(view, pending.query, pending.start, pending.end);
        if (frame < 4) requestAnimationFrame(() => reveal(frame + 1));
      };
      reveal(0);
      return true;
    };

    // CM6 初始内容必须为空，yCollab 会在 Yjs sync 后把 YText 内容推入 CM6
    // 不能用 DB content 初始化，否则与 YText sync 叠加会产生重复内容
    const state = EditorState.create({
      doc: '',
      extensions: [
        ...createEditorExtensions(resolvedTheme === 'dark'),
        blockState,
        ...blockLineNumbers,
        blockDecorations,
        blockChangeFilter,
        blockAtomicRanges,
        preventSelectionBeforeFirstBlock,
        updateCreatedOnEmptyBlock,
        emptyBlockSelected,
        blockLayer,
        copiedHighlightState,
        copiedHighlightPlugin,
        createCollabExtensions(ytext, awareness),
        Prec.high(keymap.of(blockKeymap)),
        keymap.of([
          {
            key: 'Mod-s',
            run: () => true,
          },
          {
            key: 'Mod-l',
            run: () => {
              setLangDropdownOpen((prev) => !prev);
              return true;
            },
          },
        ]),
        EditorView.updateListener.of((update) => {
          if (update.selectionSet || update.docChanged) {
            const block = getActiveBlock(update.state);
            if (block) {
              const newBlock = { language: block.language.name };
              const prev = prevActiveBlockRef.current;
              if (!prev || prev.language !== newBlock.language) {
                prevActiveBlockRef.current = newBlock;
                setActiveBlock(newBlock);
              }
            }
          }
          // Yjs 负责内容持久化；只有同步完成后的真实本地编辑，且笔记仍是默认标题时才提取标题。
          if (update.docChanged) {
            maybeReveal(update.view);
            if (!sessionSynced || !hasLocalContentEdit(update.transactions)) return;
            titleSaveView = update.view;
            if (titleSaveTimeout) clearTimeout(titleSaveTimeout);
            titleSaveTimeout = setTimeout(() => flushTitleSave(), 2000);
          }
        }),
      ],
    });

    const view = new EditorView({ state, parent: editorRef.current });
    viewRef.current = view;

    // waitForSync resolve 时用 view 实例而非 destroyed 标志做有效性检查
    // 原因：React StrictMode 会先 unmount 再 remount，旧 waitForSync 可能在 remount
    // 后才 resolve，导致 view 实例不匹配而跳过滚动。改用 view 引用对比更可靠。
    waitForSync.then(() => {
      sessionSynced = true;
      if (viewRef.current !== view) return;
      // 等待 doc 有内容后再决定滚到搜索命中还是文末。
      // CM 惰性渲染可能让 scrollHeight 逐帧增大，滚到文末时多帧滚动才能到底。
      const trySettle = (attempt: number) => {
        if (viewRef.current !== view || jumped) return;
        const waitingForJump = noteSearch.pendingNoteId === noteId && !!noteSearch.pendingQuery;
        if (waitingForJump) {
          if (maybeReveal(view)) return;
          if (attempt < 180) requestAnimationFrame(() => trySettle(attempt + 1));
          return;
        }
        if (view.state.doc.length === 0 && attempt < 20) {
          requestAnimationFrame(() => trySettle(attempt + 1));
          return;
        }
        view.dispatch({
          effects: EditorView.scrollIntoView(view.state.doc.length, { y: 'end', yMargin: 60 }),
        });
        if (attempt < 12) {
          requestAnimationFrame(() => trySettle(attempt + 1));
        }
      };
      requestAnimationFrame(() => trySettle(0));
    });

    return () => {
      // Flush only a pending title change caused by a local edit. Switching
      // without edits is a no-op, including while the initial sync is pending.
      flushTitleSave();
      if (noteService._saveNowFn === flushTitleSave) {
        noteService._saveNowFn = null;
      }
      noteCollabService.leaveNote();
      view.destroy();
      viewRef.current = null;
    };
  }, [noteService.currentNoteId]);

  useEffect(() => {
    const view = viewRef.current;
    const noteId = noteService.currentNoteId;
    if (!view || !noteId || view.state.doc.length === 0) return;
    if (noteSearch.pendingNoteId !== noteId || !noteSearch.pendingQuery) return;
    const pending = noteSearch.takePending(noteId);
    if (!pending) return;
    revealMatch(view, pending.query, pending.start, pending.end);
  }, [noteSearch.jumpToken]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const isDark = resolvedTheme === 'dark';
    view.dispatch({
      effects: [
        themeCompartment.reconfigure(createEditorTheme(isDark)),
        highlightCompartment.reconfigure(
          syntaxHighlighting(isDark ? darkHighlight : lightHighlight, { fallback: true })
        ),
      ],
    });
  }, [resolvedTheme]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 's') {
        e.preventDefault();
        toastService.show('已保存', 'success');
      }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [toastService]);

  useEffect(() => {
    if (!langDropdownOpen) return;
    const clickHandler = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest('.lang-dropdown-container')) {
        setLangDropdownOpen(false);
      }
    };
    const keyHandler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLangDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', clickHandler);
    document.addEventListener('keydown', keyHandler);
    return () => {
      document.removeEventListener('mousedown', clickHandler);
      document.removeEventListener('keydown', keyHandler);
    };
  }, [langDropdownOpen]);

  const blocks = viewRef.current ? viewRef.current.state.field(blockState) : [];
  const blockCount = blocks.length;
  const saveStatusText = {
    idle: '',
    saving: '保存中...',
    saved: '已保存',
    error: '保存失败',
  }[noteService.saveStatus];

  const languages = getLanguageList();
  const displayLanguage = activeBlock
    ? (
        languages.find((l) => l.token === activeBlock.language)?.name ?? activeBlock.language
      ).toUpperCase()
    : '';

  const handleLanguageSelect = (lang: string) => {
    const view = viewRef.current;
    if (!view || !activeBlock) return;

    changeBlockLanguage(view, lang);
    setLangDropdownOpen(false);
  };

  const editingNoteIdRef = useRef<string>('');

  const startEditingTitle = () => {
    if (!noteService.currentNote) return;
    editingNoteIdRef.current = noteService.currentNoteId;
    setEditTitle(noteService.currentNote.title);
    setIsEditingTitle(true);
    setTimeout(() => titleInputRef.current?.select(), 0);
  };

  const commitTitle = () => {
    setIsEditingTitle(false);
    const trimmed = editTitle.trim();
    const noteId = editingNoteIdRef.current;
    if (!trimmed || !noteId) return;
    const note = noteService.notes.find((n) => n.id === noteId);
    const currentTitle =
      noteId === noteService.currentNoteId ? noteService.currentNote?.title : note?.title;
    if (!currentTitle || trimmed === currentTitle) return;
    noteService.markTitleManuallyEdited(noteId);
    noteService.saveTitle(noteId, trimmed);
  };

  const connectionStatus = noteCollabService.connectionStatus;

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      {/* 离线 / 重连 Banner */}
      {connectionStatus !== 'connected' && (
        <div
          className="flex items-center justify-center px-4 py-1 text-xs"
          style={{
            background:
              connectionStatus === 'reconnecting' ? 'var(--color-warning)' : 'var(--color-error)',
            color: '#fff',
          }}
        >
          {connectionStatus === 'disconnected'
            ? '连接已断开，编辑内容将在重连后自动同步'
            : '正在重新连接...'}
        </div>
      )}
      <div className="note-toolbar flex h-16 shrink-0 items-center justify-between border-b border-[var(--border-subtle)]/70 bg-[var(--bg-surface)] px-4">
        <div className="flex min-w-0 items-center gap-2">
          {(onBack || !isWide) && (
            <button
              type="button"
              onClick={() => (onBack ? onBack() : navigate('/notes'))}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
              aria-label="返回笔记列表"
            >
              <ChevronLeft size={17} />
            </button>
          )}
          <div className="flex min-w-0 items-center gap-2">
            {isEditingTitle ? (
              <input
                ref={titleInputRef}
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                onBlur={commitTitle}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitTitle();
                  if (e.key === 'Escape') setIsEditingTitle(false);
                }}
                className="border-b border-[var(--accent)] bg-transparent text-sm font-medium text-[var(--text-primary)] outline-none"
                style={{
                  width: Math.max(96, editTitle.length * 11),
                }}
              />
            ) : (
              <span
                onDoubleClick={startEditingTitle}
                title="双击重命名"
                className="cursor-pointer truncate text-sm font-medium text-[var(--text-primary)] decoration-[var(--border-subtle)] underline-offset-4 hover:underline"
              >
                {noteService.currentNote?.title}
              </span>
            )}
            <span className="shrink-0 rounded-full bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] tabular-nums text-[var(--text-secondary)]">
              {blockCount} 个块
            </span>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {/* 在线协作者头像堆叠 */}
          {noteCollabService.collaborators.length > 0 && (
            <div className="mr-1 flex items-center">
              {noteCollabService.collaborators.slice(0, 5).map((collab) => (
                <div
                  key={collab.clientId}
                  title={collab.name}
                  className="flex items-center justify-center rounded-full text-white text-xs font-medium shrink-0"
                  style={{
                    width: 22,
                    height: 22,
                    backgroundColor: collab.color,
                    border: '2px solid var(--bg-surface)',
                    marginLeft: -6,
                    fontSize: 9,
                  }}
                >
                  {collab.name.slice(0, 1).toUpperCase()}
                </div>
              ))}
              {noteCollabService.collaborators.length > 5 && (
                <div
                  className="flex items-center justify-center rounded-full text-xs font-medium shrink-0"
                  style={{
                    width: 22,
                    height: 22,
                    backgroundColor: 'var(--bg-elevated)',
                    color: 'var(--text-secondary)',
                    border: '2px solid var(--bg-surface)',
                    marginLeft: -6,
                    fontSize: 9,
                  }}
                >
                  +{noteCollabService.collaborators.length - 5}
                </div>
              )}
            </div>
          )}
          {saveStatusText && (
            <span className="mr-1 text-xs text-[var(--text-muted)]">{saveStatusText}</span>
          )}
          <button
            type="button"
            onClick={() => setShareDialogOpen(true)}
            className="inline-flex h-8 w-8 items-center justify-center rounded-[9px] border border-[var(--border-subtle)] bg-[var(--bg-primary)] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
            title="分享笔记"
            aria-label="分享笔记"
          >
            <Share2 size={14} />
          </button>
          <div className="lang-dropdown-container relative">
            <button
              type="button"
              onClick={() => setLangDropdownOpen((prev) => !prev)}
              className="flex h-8 items-center gap-1 rounded-[9px] border border-[var(--border-subtle)] bg-[var(--bg-primary)] px-2.5 text-xs font-medium text-[var(--accent)] transition-colors hover:bg-[var(--bg-elevated)]"
            >
              {displayLanguage}
              <ChevronDown size={12} />
            </button>
            {langDropdownOpen && (
              <div className="absolute right-0 top-full z-[1000] mt-1.5 max-h-[220px] min-w-[136px] overflow-y-auto rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1.5 shadow-[0_16px_40px_-16px_rgba(0,0,0,0.28)]">
                {languages.map((lang) => (
                  <button
                    key={lang.token}
                    type="button"
                    onClick={() => handleLanguageSelect(lang.token)}
                    className={`lang-dropdown-item block w-full rounded-[8px] px-3 py-1.5 text-left text-xs transition-colors ${
                      activeBlock?.language === lang.token
                        ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent)]'
                        : 'text-[var(--text-primary)]'
                    }`}
                  >
                    {lang.name}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
      <div ref={editorRef} className="flex-1 overflow-hidden" />
      {noteService.currentNoteId && (
        <ShareDialog
          noteId={noteService.currentNoteId}
          open={shareDialogOpen}
          onClose={() => setShareDialogOpen(false)}
        />
      )}
    </div>
  );
}

export default observer(NoteEditorInner);

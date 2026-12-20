import { useCallback, useEffect } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { observer, useService } from '@rabjs/react';
import { EmbedAuthService } from './embed-auth.service';
import { NoteService } from '../../services/note.service';
import { NoteSearchService } from '../../services/note-search.service';
import { useTheme } from '../../theme/theme-provider';
import NoteEditor from '../notes/components/note-editor';

interface ReactNativeWebViewBridge {
  postMessage: (message: string) => void;
}

function getNativeBridge(): ReactNativeWebViewBridge | undefined {
  return (window as Window & { ReactNativeWebView?: ReactNativeWebViewBridge }).ReactNativeWebView;
}

function numberOrNull(value: string | null): number | null {
  if (value == null || value === '') return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
}

function NoteEmbedPage() {
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const embedAuthService = useService(EmbedAuthService);
  const noteService = useService(NoteService);
  const noteSearch = useService(NoteSearchService);
  const { setMode } = useTheme();

  // Sync theme & auth init — runs once on mount; token params are static for this WebView's lifetime
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    const themeParam = searchParams.get('theme');
    if (themeParam === 'light' || themeParam === 'dark') {
      setMode(themeParam);
    }
    const accessToken = searchParams.get('access_token') ?? '';
    const userId = searchParams.get('user_id') ?? '';
    const userName = decodeURIComponent(searchParams.get('user_name') ?? 'Mobile User');
    if (accessToken) {
      embedAuthService.initFromToken(accessToken, userId, userName);
    }
  }, []);

  // Load note when id is available and auth is ready
  useEffect(() => {
    if (!id || !embedAuthService.ready) return;
    getNativeBridge()?.postMessage(JSON.stringify({ type: 'ready' }));
    const q = (searchParams.get('q') ?? '').trim();
    if (q) {
      noteSearch.arm(
        id,
        q,
        numberOrNull(searchParams.get('start')),
        numberOrNull(searchParams.get('end'))
      );
    }
    noteService.loadNote(id);
  }, [id, embedAuthService.ready]);

  const handleBack = useCallback(() => {
    const bridge = getNativeBridge();
    if (bridge) {
      bridge.postMessage(JSON.stringify({ type: 'back' }));
    } else {
      window.history.back();
    }
  }, []);

  if (!embedAuthService.ready) {
    return (
      <div
        className="flex h-screen items-center justify-center"
        style={{ background: 'var(--bg-primary)' }}
      >
        <span className="text-sm" style={{ color: 'var(--text-muted)' }}>
          加载中...
        </span>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col" style={{ background: 'var(--bg-primary)' }}>
      <NoteEditor onBack={handleBack} />
    </div>
  );
}

export default observer(NoteEmbedPage);

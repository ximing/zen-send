import type { Transaction } from '@codemirror/state';

export const DEFAULT_NOTE_TITLE = '未命名笔记';

const LOCAL_CONTENT_EVENTS = ['input', 'delete', 'undo', 'redo'];
const BLOCK_DELIMITER_RE = /^∞∞∞([a-zA-Z0-9+-.]*)(?:;.*)?$/;
const MARKDOWN_HEADING_RE = /^#{1,2}\s+(.+)$/;

/**
 * Yjs initialization and remote updates also change the CodeMirror document,
 * but they must not trigger automatic title persistence.
 */
export function hasLocalContentEdit(transactions: readonly Transaction[]): boolean {
  return transactions.some((transaction) =>
    LOCAL_CONTENT_EVENTS.some((event) => transaction.isUserEvent(event))
  );
}

/**
 * Extract the first markdown H1/H2 heading from markdown blocks only.
 * Ignores code blocks (e.g. bash/python/yaml comments starting with `#`)
 * and returns null when no heading exists instead of falling back to the
 * default title.
 */
export function extractAutoTitleFromContent(content: string): string | null {
  let activeLanguage = 'markdown';

  for (const rawLine of content.split(/\r?\n/)) {
    const delimiterMatch = rawLine.match(BLOCK_DELIMITER_RE);
    if (delimiterMatch) {
      activeLanguage = (delimiterMatch[1] || 'markdown').toLowerCase();
      continue;
    }

    if (activeLanguage !== 'markdown' && activeLanguage !== 'md' && activeLanguage !== 'text') {
      continue;
    }

    const headingMatch = rawLine.match(MARKDOWN_HEADING_RE);
    if (headingMatch) {
      const candidate = headingMatch[1].trim();
      if (candidate) return candidate;
    }
  }

  return null;
}

/**
 * Auto-extraction only names an untitled note (`未命名笔记`).
 * Once a note has any non-default title, or while its title is still loading,
 * content edits and note switches must never overwrite the title.
 */
export function resolveAutoTitle(params: {
  currentTitle?: string | null;
  docText: string;
  isManuallyEdited: boolean;
}): string | null {
  const { currentTitle, docText, isManuallyEdited } = params;
  if (isManuallyEdited) return null;
  if (currentTitle !== DEFAULT_NOTE_TITLE) return null;

  const extracted = extractAutoTitleFromContent(docText);
  if (!extracted || extracted === DEFAULT_NOTE_TITLE) return null;
  return extracted;
}

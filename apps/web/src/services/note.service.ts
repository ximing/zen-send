import { Service } from '@rabjs/react';
import { AuthService } from './auth.service';
import { ApiService } from './api.service';
import { ToastService } from '../components/toast/toast.service';
import {
  DEFAULT_NOTE_TITLE,
  extractAutoTitleFromContent,
} from '../pages/notes/components/note-editor/title-save';
import type { NoteListItem, NoteDetail, ShareNoteResponse, SharedNoteDetail } from '@zen-send/dto';

export class NoteService extends Service {
  notes: NoteListItem[] = [];
  currentNoteId: string = '';
  currentNote: NoteDetail | null = null;
  noteListExpanded: boolean = true;
  saveStatus: 'idle' | 'saving' | 'saved' | 'error' = 'idle';
  _saveNowFn: (() => void) | null = null;
  private _manualTitleEdited: Set<string> = new Set(
    JSON.parse(localStorage.getItem('zen_send_manual_title_edited') || '[]')
  );

  private get authService() {
    return this.resolve(AuthService);
  }

  private get apiService() {
    return this.resolve(ApiService);
  }

  private get toastService() {
    return this.resolve(ToastService);
  }

  async loadNoteList(): Promise<void> {
    try {
      this.notes = await this.apiService.get<NoteListItem[]>('/api/notes');
    } catch {
      this.toastService.show('加载笔记列表失败', 'error');
    }
  }

  async loadNote(id: string): Promise<void> {
    const listItem = this.notes.find((n) => n.id === id);
    if (listItem) {
      this.currentNote = {
        id: listItem.id,
        userId: '',
        title: listItem.title,
        content: '',
        sortOrder: listItem.sortOrder,
        createdAt: 0,
        updatedAt: listItem.updatedAt,
      };
    } else {
      this.currentNote = {
        id,
        userId: '',
        title: '...',
        content: '',
        sortOrder: 0,
        createdAt: 0,
        updatedAt: 0,
      };
    }
    this.currentNoteId = id;
    try {
      const note = await this.apiService.get<NoteDetail>(`/api/notes/${id}`);
      if (this.currentNoteId === id) {
        this.currentNote = note;
        const listNote = this.notes.find((n) => n.id === id);
        if (!listNote) {
          this.notes.push({
            id: note.id,
            title: note.title,
            sortOrder: note.sortOrder,
            updatedAt: note.updatedAt,
          });
        } else {
          listNote.title = note.title;
          listNote.updatedAt = note.updatedAt;
        }
      }
      this.noteListExpanded = true;
    } catch {
      this.toastService.show('加载笔记失败', 'error');
    }
  }

  async createNote(): Promise<void> {
    try {
      const note = await this.apiService.post<NoteDetail>('/api/notes', {});
      this.notes.push({
        id: note.id,
        title: note.title,
        sortOrder: note.sortOrder,
        updatedAt: note.updatedAt,
      });
      this.currentNoteId = note.id;
      this.currentNote = note;
    } catch {
      this.toastService.show('创建笔记失败', 'error');
    }
  }

  async saveTitle(id: string, title: string): Promise<void> {
    this.saveStatus = 'saving';
    try {
      // Content is persisted by Yjs. Title saves must never write a stale or
      // not-yet-synchronized CodeMirror document back to the notes table.
      await this.apiService.patch(`/api/notes/${id}`, { title });
      this.saveStatus = 'saved';
      const listItem = this.notes.find((n) => n.id === id);
      if (listItem) {
        listItem.title = title;
      }
      if (this.currentNote && this.currentNote.id === id) {
        this.currentNote.title = title;
        this.currentNote.updatedAt = Math.floor(Date.now() / 1000);
      }
    } catch {
      this.saveStatus = 'error';
      this.toastService.show('保存笔记失败', 'error');
    }
  }

  async deleteNote(id: string): Promise<void> {
    try {
      await this.apiService.delete(`/api/notes/${id}`);
      this.notes = this.notes.filter((n) => n.id !== id);
      if (this.currentNoteId === id) {
        this.currentNoteId = '';
        this.currentNote = null;
      }
    } catch {
      this.toastService.show('删除笔记失败', 'error');
    }
  }

  async enableShare(noteId: string): Promise<string> {
    const { shareToken } = await this.apiService.post<ShareNoteResponse>(
      `/api/notes/${noteId}/share`,
      {}
    );
    if (this.currentNote && this.currentNote.id === noteId) {
      this.currentNote.isShared = true;
      this.currentNote.shareToken = shareToken;
    }
    return shareToken;
  }

  async disableShare(noteId: string): Promise<void> {
    await this.apiService.delete(`/api/notes/${noteId}/share`);
    if (this.currentNote && this.currentNote.id === noteId) {
      this.currentNote.isShared = false;
    }
  }

  async getSharedNote(token: string): Promise<SharedNoteDetail> {
    return this.apiService.get<SharedNoteDetail>(`/api/notes/share/${token}`);
  }

  setCurrentNoteId(id: string): void {
    this.currentNoteId = id;
  }

  toggleNoteList(): void {
    this.noteListExpanded = !this.noteListExpanded;
  }

  extractTitleFromContent(content: string): string {
    return extractAutoTitleFromContent(content) ?? DEFAULT_NOTE_TITLE;
  }

  shouldAutoExtractTitle(noteId: string): boolean {
    return !this._manualTitleEdited.has(noteId);
  }

  markTitleManuallyEdited(noteId: string): void {
    this._manualTitleEdited.add(noteId);
    localStorage.setItem(
      'zen_send_manual_title_edited',
      JSON.stringify([...this._manualTitleEdited])
    );
  }
}

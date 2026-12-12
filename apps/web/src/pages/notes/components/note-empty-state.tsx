import { observer, useService } from '@rabjs/react';
import { useNavigate } from 'react-router-dom';
import { NotebookPen, Plus } from 'lucide-react';
import { NoteService } from '../../../services/note.service';

function NoteEmptyState() {
  const noteService = useService(NoteService);
  const navigate = useNavigate();

  const handleCreate = async () => {
    await noteService.createNote();
    if (noteService.currentNoteId) {
      navigate(`/notes/${noteService.currentNoteId}`);
    }
  };

  return (
    <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
      <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-[18px] bg-[var(--bg-elevated)] text-[var(--text-secondary)]">
        <NotebookPen size={24} strokeWidth={1.7} />
      </div>
      <p className="text-[15px] font-medium text-[var(--text-primary)]">选择或新建一篇笔记</p>
      <p className="mt-1.5 text-xs text-[var(--text-secondary)]">
        支持多语言代码块与多端实时协作同步
      </p>
      <button
        type="button"
        onClick={handleCreate}
        className="mt-5 inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-[var(--primary)] px-4 text-xs font-medium text-[var(--on-primary)] transition-colors hover:bg-[var(--primary-hover)]"
      >
        <Plus size={15} />
        新建笔记
      </button>
    </div>
  );
}

export default observer(NoteEmptyState);

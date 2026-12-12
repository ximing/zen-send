import { observer } from '@rabjs/react';
import NavContent from '../nav-content';

function SidebarInner() {
  return (
    <aside className="h-full w-[248px] shrink-0 border-r border-[var(--border-subtle)]/70 bg-[var(--bg-sidebar)]">
      <NavContent />
    </aside>
  );
}

export default observer(SidebarInner);

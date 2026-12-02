import { observer } from '@rabjs/react';
import NavContent from '../nav-content';

function SidebarInner() {
  return (
    <aside className="h-full w-[248px] shrink-0 bg-[var(--bg-sidebar)]">
      <NavContent />
    </aside>
  );
}

export default observer(SidebarInner);

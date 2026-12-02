import { observer } from '@rabjs/react';
import NavContent from '../nav-content';

interface DrawerProps {
  isOpen: boolean;
  onClose: () => void;
}

function DrawerInner({ isOpen, onClose }: DrawerProps) {
  return (
    <div
      className={`fixed inset-0 z-50 transition-colors duration-250 ${isOpen ? 'visible' : 'invisible'}`}
      role="dialog"
      aria-modal="true"
      aria-label="导航菜单"
      aria-hidden={!isOpen}
    >
      <button
        type="button"
        aria-label="关闭导航菜单"
        className={`absolute inset-0 h-full w-full cursor-default bg-black/40 transition-opacity duration-250 ${
          isOpen ? 'opacity-100' : 'opacity-0'
        }`}
        onClick={onClose}
        tabIndex={isOpen ? 0 : -1}
      />

      <div
        className={`absolute bottom-0 left-0 top-0 w-[min(300px,86vw)] bg-[var(--bg-elevated)] shadow-2xl transition-transform duration-250 ease-out ${
          isOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <NavContent onNavigate={onClose} />
      </div>
    </div>
  );
}

export default observer(DrawerInner);

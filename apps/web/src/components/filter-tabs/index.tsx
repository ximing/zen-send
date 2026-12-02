import { observer, useService } from '@rabjs/react';
import { HomeService, type TransferFilter } from '../../pages/home/home.service';

const FILTERS: { label: string; value: TransferFilter }[] = [
  { label: '全部', value: 'all' },
  { label: '文件', value: 'file' },
  { label: '文字', value: 'text' },
];

function FilterTabsInner() {
  const homeService = useService(HomeService);

  return (
    <div className="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-3 px-5 md:px-6">
      <div className="flex items-center gap-2.5">
        <h2 className="text-sm font-semibold text-[var(--text-primary)]">传输记录</h2>
        <span className="rounded-full bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] tabular-nums text-[var(--text-secondary)]">
          {homeService.filteredTransfers.length}
        </span>
      </div>

      <div
        className="inline-flex rounded-[11px] bg-[var(--bg-elevated)] p-1"
        role="group"
        aria-label="筛选传输记录"
      >
        {FILTERS.map((filter) => {
          const isActive = homeService.filter === filter.value;
          return (
            <button
              key={filter.value}
              type="button"
              onClick={() => homeService.setTypeFilter(filter.value)}
              aria-pressed={isActive}
              className={`h-7 rounded-[8px] px-3.5 text-xs transition-all ${
                isActive
                  ? 'bg-[var(--bg-surface)] font-medium text-[var(--text-primary)] shadow-[0_1px_3px_rgba(44,44,44,0.08)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {filter.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export default observer(FilterTabsInner);

import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from '@tanstack/react-table';
import {
  TbArrowDown as ArrowDown,
  TbArrowUp as ArrowUp,
  TbArrowsSort as ArrowUpDown,
  TbChevronLeft as ChevronLeft,
  TbChevronRight as ChevronRight,
  TbZoomCancel as SearchX,
} from 'react-icons/tb';
import { useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/overlays';
import { Card, Skeleton } from '@/components/ui/primitives';
import { useRowsReveal } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { EmptyState, ErrorState } from './states';

declare module '@tanstack/react-table' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface ColumnMeta<TData, TValue> {
    align?: 'left' | 'right' | 'center';
    /** Hide below this breakpoint to keep the table usable on small screens. */
    hideBelow?: 'sm' | 'md' | 'lg' | 'xl' | '2xl';
    /** Allow the cell text to wrap (cells stay on one line by default). */
    wrap?: boolean;
  }
}

export interface DataTableProps<T> {
  columns: ColumnDef<T, unknown>[];
  data: T[];
  /** Total rows on the server, for pagination. */
  total: number;
  page: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (pageSize: number) => void;
  sorting?: SortingState;
  onSortingChange?: (sorting: SortingState) => void;
  loading?: boolean;
  error?: boolean;
  onRetry?: () => void;
  onRowClick?: (row: T) => void;
  getRowId?: (row: T) => string;
  emptyTitle?: string;
  caption?: string;
  /**
   * Card rendering for phones. When given, screens narrower than 640px show a
   * list of cards instead of the table (DESIGN_SYSTEM.md §5).
   */
  renderCard?: (row: T) => ReactNode;
}

const PAGE_SIZES = [10, 20, 50, 100];

const hideClass = {
  sm: 'hidden sm:table-cell',
  md: 'hidden md:table-cell',
  lg: 'hidden lg:table-cell',
  xl: 'hidden xl:table-cell',
  '2xl': 'hidden 2xl:table-cell',
};
const alignClass = { left: 'text-left', right: 'text-right', center: 'text-center' };

/**
 * Server-driven table: the parent owns page, page size and sorting, and
 * fetches accordingly. Loading, empty and error states render inside the
 * table frame so the layout does not jump.
 */
export function DataTable<T>({
  columns,
  data,
  total,
  page,
  pageSize,
  onPageChange,
  onPageSizeChange,
  sorting = [],
  onSortingChange,
  loading,
  error,
  onRetry,
  onRowClick,
  getRowId,
  emptyTitle,
  caption,
  renderCard,
}: DataTableProps<T>) {
  const { t } = useTranslation(['ui', 'common']);

  const table = useReactTable({
    data,
    columns,
    getCoreRowModel: getCoreRowModel(),
    manualPagination: true,
    manualSorting: true,
    enableSortingRemoval: true,
    rowCount: total,
    getRowId,
    state: { sorting, pagination: { pageIndex: page - 1, pageSize } },
    onSortingChange: (updater) => {
      const next = typeof updater === 'function' ? updater(sorting) : updater;
      onSortingChange?.(next);
    },
  });

  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const columnCount = table.getVisibleLeafColumns().length;
  // Rows ease in when a different set arrives (load, filter, sort, page); a
  // background refresh of the same rows does not replay it.
  const tableRef = useRef<HTMLTableElement>(null);
  const rowKey =
    loading || error
      ? ''
      : table
          .getRowModel()
          .rows.map((r) => r.id)
          .join('|');
  useRowsReveal(tableRef, rowKey);

  let body;
  if (error) {
    body = (
      <tr>
        <td colSpan={columnCount}>
          <ErrorState onRetry={onRetry} />
        </td>
      </tr>
    );
  } else if (loading) {
    body = Array.from({ length: Math.min(pageSize, 8) }, (_, i) => (
      <tr key={`skeleton-${i}`} className="border-b border-border last:border-0">
        {table.getVisibleLeafColumns().map((col) => (
          <td
            key={col.id}
            className={cn(
              'px-4 py-3',
              col.columnDef.meta?.hideBelow && hideClass[col.columnDef.meta.hideBelow],
            )}
          >
            <Skeleton className="h-4 w-full max-w-32" />
          </td>
        ))}
      </tr>
    ));
  } else if (data.length === 0) {
    body = (
      <tr>
        <td colSpan={columnCount}>
          <EmptyState icon={SearchX} title={emptyTitle ?? t('table.noRows')} />
        </td>
      </tr>
    );
  } else {
    body = table.getRowModel().rows.map((row) => (
      <tr
        key={row.id}
        data-row
        onClick={onRowClick ? () => onRowClick(row.original) : undefined}
        className={cn(
          'border-b border-border last:border-0',
          onRowClick && 'cursor-pointer hover:bg-primary-soft/50',
        )}
      >
        {row.getVisibleCells().map((cell) => {
          const meta = cell.column.columnDef.meta;
          return (
            <td
              key={cell.id}
              className={cn(
                'px-4 py-3 align-middle',
                !meta?.wrap && 'whitespace-nowrap',
                alignClass[meta?.align ?? 'left'],
                meta?.hideBelow && hideClass[meta.hideBelow],
              )}
            >
              {flexRender(cell.column.columnDef.cell, cell.getContext())}
            </td>
          );
        })}
      </tr>
    ));
  }

  return (
    <Card className="overflow-hidden">
      {renderCard ? (
        <div className="sm:hidden" aria-busy={loading || undefined}>
          {error ? (
            <ErrorState onRetry={onRetry} />
          ) : loading ? (
            <ul className="divide-y divide-border">
              {Array.from({ length: 4 }, (_, i) => (
                <li key={i} className="flex flex-col gap-2 p-4">
                  <Skeleton className="h-4 w-1/2" />
                  <Skeleton className="h-4 w-3/4" />
                </li>
              ))}
            </ul>
          ) : data.length === 0 ? (
            <EmptyState icon={SearchX} title={emptyTitle ?? t('table.noRows')} />
          ) : (
            <ul className="divide-y divide-border">
              {table.getRowModel().rows.map((row) => (
                <li key={row.id}>
                  {onRowClick ? (
                    <button
                      type="button"
                      className="block w-full p-4 text-left hover:bg-primary-soft/50"
                      onClick={() => onRowClick(row.original)}
                    >
                      {renderCard(row.original)}
                    </button>
                  ) : (
                    <div className="p-4">{renderCard(row.original)}</div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
      <div className={cn('overflow-x-auto', renderCard && 'hidden sm:block')}>
        <table
          ref={tableRef}
          className="w-full border-collapse text-sm"
          aria-busy={loading || undefined}
        >
          {caption ? <caption className="sr-only">{caption}</caption> : null}
          <thead className="bg-surface-muted text-[0.75rem] font-bold tracking-[0.02em] text-text-secondary">
            {table.getHeaderGroups().map((group) => (
              <tr key={group.id} className="border-b border-border">
                {group.headers.map((header) => {
                  const meta = header.column.columnDef.meta;
                  const sortable = header.column.getCanSort() && !!onSortingChange;
                  const sorted = header.column.getIsSorted();
                  const SortIcon =
                    sorted === 'asc' ? ArrowUp : sorted === 'desc' ? ArrowDown : ArrowUpDown;
                  const content = header.isPlaceholder
                    ? null
                    : flexRender(header.column.columnDef.header, header.getContext());
                  return (
                    <th
                      key={header.id}
                      scope="col"
                      aria-sort={
                        sorted === 'asc'
                          ? 'ascending'
                          : sorted === 'desc'
                            ? 'descending'
                            : undefined
                      }
                      className={cn(
                        'whitespace-nowrap px-4 py-2.5 text-label font-semibold text-text-neutral',
                        alignClass[meta?.align ?? 'left'],
                        meta?.hideBelow && hideClass[meta.hideBelow],
                      )}
                    >
                      {sortable ? (
                        <button
                          type="button"
                          onClick={header.column.getToggleSortingHandler()}
                          className="-mx-1 inline-flex items-center gap-1 rounded-sm px-1 hover:text-text"
                          title={sorted === 'asc' ? t('table.sortDesc') : t('table.sortAsc')}
                        >
                          {content}
                          <SortIcon
                            className={cn('size-3.5', !sorted && 'opacity-40')}
                            aria-hidden
                          />
                        </button>
                      ) : (
                        content
                      )}
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>
          <tbody>{body}</tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3">
        <p className="text-label text-text-muted tabular" aria-live="polite">
          {t('common:pagination.showing', { from, to, total })}
        </p>
        <div className="flex items-center gap-3">
          {onPageSizeChange ? (
            <div className="hidden items-center gap-2 sm:flex">
              <span className="text-label text-text-muted">{t('common:pagination.perPage')}</span>
              <Select value={String(pageSize)} onValueChange={(v) => onPageSizeChange(Number(v))}>
                <SelectTrigger className="h-9 w-20" aria-label={t('common:pagination.perPage')}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PAGE_SIZES.map((size) => (
                    <SelectItem key={size} value={String(size)}>
                      {size}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}
          <div className="flex items-center gap-1">
            <Button
              variant="outline"
              size="icon-sm"
              onClick={() => onPageChange(page - 1)}
              disabled={page <= 1 || loading}
              aria-label={t('common:pagination.previous')}
            >
              <ChevronLeft />
            </Button>
            <span className="min-w-16 text-center text-label text-text tabular">
              {page} / {pageCount}
            </span>
            <Button
              variant="outline"
              size="icon-sm"
              onClick={() => onPageChange(page + 1)}
              disabled={page >= pageCount || loading}
              aria-label={t('common:pagination.next')}
            >
              <ChevronRight />
            </Button>
          </div>
        </div>
      </div>
    </Card>
  );
}

"use client";

import * as React from "react";
import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
} from "lucide-react";
import { PAGE_SIZES, paginateRows } from "@/lib/pagination";

export function usePagination<T>(
  rows: readonly T[],
  resetKey?: string,
  initialPageSize = 10,
) {
  const [requestedPage, setPage] = React.useState(1);
  const [pageSize, setSize] = React.useState(initialPageSize);
  const result = paginateRows(rows, requestedPage, pageSize);
  const previousKey = React.useRef(resetKey);
  const reset = previousKey.current !== resetKey;
  const current = reset ? paginateRows(rows, 1, pageSize) : result;
  React.useEffect(() => {
    if (previousKey.current !== resetKey) {
      previousKey.current = resetKey;
      setPage(1);
    } else if (requestedPage !== result.page) setPage(result.page);
  }, [resetKey, requestedPage, result.page]);
  return {
    ...current,
    setPage,
    setPageSize: (size: number) => {
      setSize(size);
      setPage(1);
    },
  };
}

export type PaginationState = ReturnType<typeof usePagination>;

export function Pagination({
  pagination,
  label = "Records",
  disabled = false,
}: {
  pagination: Pick<
    PaginationState,
    | "page"
    | "pageSize"
    | "pageCount"
    | "total"
    | "first"
    | "last"
    | "setPage"
    | "setPageSize"
  >;
  label?: string;
  disabled?: boolean;
}) {
  const {
    page,
    pageSize,
    pageCount,
    total,
    first,
    last,
    setPage,
    setPageSize,
  } = pagination;
  const buttonClass =
    "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-slate-300 text-slate-600 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-35 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800";
  return (
    <nav
      aria-label={`${label} pagination`}
      className="flex min-w-0 flex-col gap-3 border-t border-slate-200 bg-white px-3 py-3 text-xs dark:border-slate-800 dark:bg-slate-900 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 sm:justify-start">
        <span
          className="tabular-nums text-slate-600 dark:text-slate-400"
          aria-live="polite"
        >
          {first}-{last} of {total}
        </span>
        <label className="flex items-center gap-2 text-slate-600 dark:text-slate-400">
          Rows
          <select
            aria-label={`${label} rows per page`}
            value={pageSize}
            disabled={disabled}
            onChange={(event) => setPageSize(Number(event.target.value))}
            className="h-8 w-[4.5rem] rounded-md border border-slate-300 bg-white px-2 text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
          >
            {[...new Set([...PAGE_SIZES, pageSize])]
              .sort((a, b) => a - b)
              .map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
          </select>
        </label>
      </div>
      <div className="flex items-center justify-between gap-1.5 sm:justify-end">
        <button
          type="button"
          title="First page"
          aria-label={`${label} first page`}
          disabled={disabled || page === 1}
          onClick={() => setPage(1)}
          className={buttonClass}
        >
          <ChevronsLeft className="h-4 w-4" />
        </button>
        <button
          type="button"
          title="Previous page"
          aria-label={`${label} previous page`}
          disabled={disabled || page === 1}
          onClick={() => setPage(page - 1)}
          className={buttonClass}
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        <label className="flex shrink-0 items-center gap-1.5 whitespace-nowrap text-slate-600 dark:text-slate-400">
          Page
          <input
            aria-label={`${label} page number`}
            type="number"
            min={1}
            max={pageCount}
            value={page}
            disabled={disabled}
            onChange={(event) => {
              if (event.target.value)
                setPage(
                  Math.min(pageCount, Math.max(1, Number(event.target.value))),
                );
            }}
            className="h-8 w-12 rounded-md border border-slate-300 bg-white px-1 text-center tabular-nums text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
          />
          <span className="tabular-nums">of {pageCount}</span>
        </label>
        <button
          type="button"
          title="Next page"
          aria-label={`${label} next page`}
          disabled={disabled || page === pageCount}
          onClick={() => setPage(page + 1)}
          className={buttonClass}
        >
          <ChevronRight className="h-4 w-4" />
        </button>
        <button
          type="button"
          title="Last page"
          aria-label={`${label} last page`}
          disabled={disabled || page === pageCount}
          onClick={() => setPage(pageCount)}
          className={buttonClass}
        >
          <ChevronsRight className="h-4 w-4" />
        </button>
      </div>
    </nav>
  );
}

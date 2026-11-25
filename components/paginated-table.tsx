"use client";

import * as React from "react";
import { Pagination, usePagination } from "@/components/pagination";
import { cn } from "@/lib/utils";

export function TableScroll({
  children,
  label = "Records",
  className,
}: {
  children: React.ReactNode;
  label?: string;
  className?: string;
}) {
  return (
    <div
      tabIndex={0}
      role="region"
      aria-label={`${label} table scroll area`}
      className={cn(
        "dashboard-table-scroll max-h-[min(56dvh,36rem)] w-full min-w-0 max-w-full overflow-auto overscroll-contain focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500 [&_table]:min-w-full [&_thead]:sticky [&_thead]:top-0 [&_thead]:z-10 [&_thead]:bg-slate-50 dark:[&_thead]:bg-slate-800 [&_th]:whitespace-normal [&_td]:align-top [&_td]:[overflow-wrap:anywhere]",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function PaginatedTable<T>({
  rows,
  children,
  label = "Records",
  resetKey,
  pageSize = 10,
  loading = false,
  className,
}: {
  rows: readonly T[];
  children: (pageRows: T[], startIndex: number) => React.ReactNode;
  label?: string;
  resetKey?: string;
  pageSize?: number;
  loading?: boolean;
  className?: string;
}) {
  const pagination = usePagination(rows, resetKey, pageSize);
  return (
    <div className={cn("w-full min-w-0 max-w-full overflow-hidden", className)}>
      <TableScroll label={label}>
        {children(pagination.rows, pagination.startIndex)}
      </TableScroll>
      <Pagination pagination={pagination} label={label} disabled={loading} />
    </div>
  );
}

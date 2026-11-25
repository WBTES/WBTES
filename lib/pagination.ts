export const PAGE_SIZES = [10, 25, 50, 100] as const;

export function paginateRows<T>(
  rows: readonly T[],
  requestedPage = 1,
  requestedSize = 10,
) {
  const pageSize =
    Number.isFinite(requestedSize) && requestedSize > 0
      ? Math.max(1, Math.floor(requestedSize))
      : 10;
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const page = Math.min(
    pageCount,
    Math.max(1, Number.isFinite(requestedPage) ? Math.floor(requestedPage) : 1),
  );
  const startIndex = (page - 1) * pageSize;
  return {
    rows: rows.slice(startIndex, startIndex + pageSize),
    page,
    pageSize,
    pageCount,
    total: rows.length,
    startIndex,
    first: rows.length ? startIndex + 1 : 0,
    last: Math.min(startIndex + pageSize, rows.length),
  };
}

export function getAdminStorePage<T>(rows: readonly T[], page: number, size: number) {
  const pageSize = [5, 10, 20, 50].includes(size) ? size : 10;
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const currentPage = Math.max(0, Math.min(Number.isSafeInteger(page) ? page : 0, pageCount - 1));
  const offset = currentPage * pageSize;
  const pages: (number | "before" | "after")[] = [];
  if (pageCount <= 7) {
    for (let i = 0; i < pageCount; i++) pages.push(i);
  } else {
    const start = Math.max(1, Math.min(currentPage - 1, pageCount - 6));
    const end = Math.min(pageCount - 2, start + 4);
    pages.push(0);
    if (start > 1) pages.push("before");
    for (let i = start; i <= end; i++) pages.push(i);
    if (end < pageCount - 2) pages.push("after");
    pages.push(pageCount - 1);
  }
  return { rows: rows.slice(offset, offset + pageSize), currentPage, pageCount,
    first: rows.length ? offset + 1 : 0, last: Math.min(offset + pageSize, rows.length), pages };
}

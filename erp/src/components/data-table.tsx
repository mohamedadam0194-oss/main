"use client";
import { flexRender, getCoreRowModel, getFilteredRowModel, getPaginationRowModel, getSortedRowModel, useReactTable, type ColumnDef, type SortingState } from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { clsx } from "clsx";
import { useMemo, useState } from "react";
import { useT } from "./i18n";

export interface Col { key: string; label: string; numeric?: boolean }
export interface TableRow { id: string; cells: Record<string, React.ReactNode>; values: Record<string, string | number | null> }

/** Cells are rendered on the server; sorting, filtering and paging use the plain values. */
export function DataTable({ cols, rows, empty }: { cols: Col[]; rows: TableRow[]; empty: string }) {
  const t = useT();
  const [sorting, setSorting] = useState<SortingState>([]);
  const [globalFilter, setFilter] = useState("");
  const columns = useMemo<ColumnDef<TableRow>[]>(() => cols.map((c) => ({ id: c.key, header: c.label, accessorFn: (r) => r.values[c.key] ?? "", enableSorting: c.label !== "", cell: ({ row }) => row.original.cells[c.key] })), [cols]);
  const table = useReactTable({
    data: rows, columns, state: { sorting, globalFilter }, onSortingChange: setSorting, onGlobalFilterChange: setFilter, globalFilterFn: "includesString", getRowId: (r) => r.id,
    getCoreRowModel: getCoreRowModel(), getSortedRowModel: getSortedRowModel(), getFilteredRowModel: getFilteredRowModel(), getPaginationRowModel: getPaginationRowModel(), initialState: { pagination: { pageSize: 25 } }, autoResetPageIndex: false,
  });
  if (!rows.length) return <p className="py-6 text-muted">{empty}</p>;
  const numeric = new Set(cols.filter((c) => c.numeric).map((c) => c.key));
  const pages = table.getPageCount();
  return (
    <div>
      {rows.length > 5 && <input type="search" className="field no-print mb-3 max-w-xs" placeholder={t("Filter this list")} aria-label={t("Filter this list")} value={globalFilter} onChange={(e) => { setFilter(e.target.value); table.setPageIndex(0); }} />}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse">
          <thead>
            <tr>{table.getFlatHeaders().map((h) => {
              const s = h.column.getIsSorted();
              const Icon = s === "asc" ? ArrowUp : s === "desc" ? ArrowDown : ArrowUpDown;
              return (
                <th key={h.id} scope="col" aria-sort={s === "asc" ? "ascending" : s === "desc" ? "descending" : "none"} className={clsx("border-b border-line px-2 py-1.5 font-medium text-muted whitespace-nowrap", numeric.has(h.id) ? "text-end" : "text-start")}>
                  {h.column.getCanSort() ? <button type="button" className="inline-flex items-center gap-1" onClick={h.column.getToggleSortingHandler()}>{flexRender(h.column.columnDef.header, h.getContext())}<Icon size={12} aria-hidden className={s ? "" : "opacity-40"} /></button> : null}
                </th>
              );
            })}</tr>
          </thead>
          <tbody>{table.getRowModel().rows.map((r) => <tr key={r.id} className="border-b border-line last:border-0 hover:bg-tint">{r.getVisibleCells().map((c) => <td key={c.id} className={clsx("px-2 py-2 align-top", numeric.has(c.column.id) && "text-end")}>{flexRender(c.column.columnDef.cell, c.getContext())}</td>)}</tr>)}</tbody>
        </table>
      </div>
      {!table.getRowModel().rows.length && <p className="py-6 text-muted">{t("Nothing matches this filter.")}</p>}
      {pages > 1 && <div className="no-print mt-3 flex items-center gap-3">
        <button className="btn" onClick={() => table.previousPage()} disabled={!table.getCanPreviousPage()}>{t("Previous")}</button>
        <span className="text-muted">{t("Page {n} of {m}", { n: table.getState().pagination.pageIndex + 1, m: pages })}</span>
        <button className="btn" onClick={() => table.nextPage()} disabled={!table.getCanNextPage()}>{t("Next")}</button>
      </div>}
    </div>
  );
}

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const require = createRequire(import.meta.url);
function loadModule(path, dependencies = {}) {
  const compiled = ts.transpileModule(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.React },
  }).outputText;
  const module = { exports: {} };
  new Function("require", "module", "exports", compiled)((name) => dependencies[name] ?? require(name), module, module.exports);
  return module.exports;
}
const helpers = loadModule("lib/pagination.ts");
const pagination = loadModule("components/pagination.tsx", { "@/lib/pagination": helpers });
const tables = loadModule("components/paginated-table.tsx", {
  "@/components/pagination": pagination, "@/lib/utils": loadModule("lib/utils.ts"),
});
const { DataTable } = loadModule("components/data-table.tsx", {
  "@/components/pagination": pagination, "@/components/paginated-table": tables, "@/lib/utils": loadModule("lib/utils.ts"),
});
const { paginateRows } = helpers;
const records = Array.from({ length: 83 }, (_, index) => ({ id: `teacher-${index}`, name: `Teacher ${index + 1}` }));

test("default paging returns ten records without mutating the complete dataset", () => {
  const before = structuredClone(records);
  const result = paginateRows(records);
  assert.equal(result.rows.length, 10);
  assert.equal(result.total, 83);
  assert.equal(result.pageCount, 9);
  assert.equal(result.first, 1);
  assert.equal(result.last, 10);
  assert.deepEqual(records, before);
  assert.equal(result.rows[0], records[0]);
});

test("page boundaries are contiguous with no missing or duplicated records", () => {
  const combined = [];
  for (let page = 1; page <= 9; page++) combined.push(...paginateRows(records, page).rows);
  assert.deepEqual(combined, records);
  const last = paginateRows(records, 9);
  assert.equal(last.first, 81);
  assert.equal(last.last, 83);
  assert.equal(last.startIndex, 80);
});

test("page sizes and direct page selection preserve exact row offsets", () => {
  for (const size of helpers.PAGE_SIZES) {
    const result = paginateRows(records, 2, size);
    assert.equal(result.pageSize, size);
    assert.equal(result.pageCount, Math.ceil(records.length / size));
    assert.equal(result.rows[0], records[result.startIndex]);
  }
  assert.equal(paginateRows(records, 3, 25).first, 51);
});

test("empty data has an honest zero count and a usable first page", () => {
  const result = paginateRows([], 9);
  assert.deepEqual(result.rows, []);
  assert.deepEqual([result.first, result.last, result.total, result.page, result.pageCount], [0, 0, 0, 1, 1]);
});

test("deletions and filtering clamp stale page requests", () => {
  const result = paginateRows(records.slice(0, 12), 9);
  assert.equal(result.page, 2);
  assert.equal(result.first, 11);
  assert.equal(result.last, 12);
});

test("invalid and fractional page inputs cannot create negative or empty pages", () => {
  for (const page of [-10, 0, NaN, Infinity]) assert.equal(paginateRows(records, page).page, 1);
  for (const size of [-10, 0, NaN, Infinity]) assert.equal(paginateRows(records, 1, size).pageSize, 10);
  assert.equal(paginateRows(records, 2.9, 0.5).pageSize, 1);
  assert.equal(paginateRows(records, 2.9).page, 2);
  assert.equal(paginateRows(records, 900).page, 9);
});

test("wide tables have a labeled, keyboard-focusable, bounded scrolling region", () => {
  const html = renderToStaticMarkup(React.createElement(tables.TableScroll, { label: "Teachers" }, "table"));
  assert.match(html, /role="region"/);
  assert.match(html, /tabindex="0"/);
  assert.match(html, /Teachers table scroll area/);
  assert.match(html, /overflow-auto/);
  assert.match(html, /56dvh/);
  assert.match(html, /sticky/);
});

test("shared DataTable renders only its first page and keeps pagination outside scrolling", () => {
  const html = renderToStaticMarkup(React.createElement(DataTable, {
    rows: records, label: "Teachers", columns: [{ key: "name", label: "Teacher" }], searchKeys: ["name"],
    onEdit: () => {}, onDelete: () => {},
  }));
  assert.equal((html.match(/aria-label="Edit"/g) ?? []).length, 10);
  assert.equal((html.match(/aria-label="Delete"/g) ?? []).length, 10);
  assert.match(html, /1-10 of 83/);
  assert.match(html, /Teacher 10/);
  assert.doesNotMatch(html, /Teacher 11/);
  assert.match(html, /Search teachers/);
  assert.match(html, /<\/table><\/div><nav/);
});

test("empty DataTable and loading controls are accessible and disabled appropriately", () => {
  const html = renderToStaticMarkup(React.createElement(DataTable, {
    rows: [], columns: [{ key: "name", label: "Teacher" }], label: "Teachers",
  }));
  assert.match(html, /colSpan="1"|colspan="1"/);
  assert.match(html, /0-0 of 0/);
  assert.match(html, /Teachers next page" disabled/);
  const loading = renderToStaticMarkup(React.createElement(tables.PaginatedTable, {
    rows: records, loading: true, label: "Loading records", children: () => React.createElement("table"),
  }));
  assert.match(loading, /Loading records rows per page" disabled/);
  assert.match(loading, /Loading records next page" disabled/);
});

test("render-prop tables get page rows but leave full records available to exports and totals", () => {
  let received;
  const html = renderToStaticMarkup(React.createElement(tables.PaginatedTable, {
    rows: records, pageSize: 25, label: "Assignments", children: (rows, offset) => {
      received = { rows, offset };
      return React.createElement("table");
    },
  }));
  assert.equal(received.rows.length, 25);
  assert.equal(received.offset, 0);
  assert.equal(records.length, 83);
  assert.match(html, /1-25 of 83/);
});

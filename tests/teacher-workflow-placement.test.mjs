import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const require = createRequire(import.meta.url);
const teachersPath = "app/(app)/admin/teachers/page.tsx";
const assignmentsPath = "app/(app)/admin/assignments/page.tsx";
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
function loadPage({ configured = true, fail = "", path = teachersPath } = {}) {
  const calls = [];
  const updates = [];
  const records = {
    evaluationPeriods: [{ id: "period", data: { id: "untrusted", semester: "1st", academicYear: "2026-2027" } }],
    users: [{ id: "student-uid", data: { uid: "untrusted", role: "student", studentNumber: "0001" } }],
    teacherAssignments: [{ id: "assignment", data: { id: "untrusted", teacherId: "teacher", setupId: "existing-setup" } }],
  };
  function AssignmentWorkflow() { return null; }
  const firestore = {
    collection: (_, name) => ({ name }),
    where: (field, operator, value) => ({ field, operator, value }),
    query: (ref, ...filters) => ({ ...ref, filters }),
    getDocs: async (ref) => {
      calls.push(ref);
      if (fail === ref.name) throw new Error("Unable to load assignment data");
      return { docs: records[ref.name].map((record) => ({ id: record.id, data: () => record.data })) };
    },
  };
  const dependencies = {
    react: { ...React, useState: (initial) => [typeof initial === "function" ? initial() : initial, (value) => updates.push(value)], useEffect: () => {}, useMemo: (fn) => fn(), useCallback: (fn) => fn },
    "firebase/firestore": firestore,
    "@/lib/firebase/client": { db: {}, firebaseReady: configured },
    "@/lib/use-programs": { usePrograms: () => ({ programs: [] }) },
    "@/components/data-table": { PageHeader: "page-header", DataTable: "data-table", Modal: "modal", FormField: "form-field", inputCls: "" },
    "@/components/admin/assignment-workflow": { AssignmentWorkflow },
    "@/components/paginated-table": { PaginatedTable: "paginated-table" },
    "@/lib/utils": { formatSubjectLabel: (subject) => subject.name },
    "@/lib/authenticated-fetch": {},
    "@/lib/firebase/assignment-setup-dependencies": {},
    "next/link": { default: "a" },
    "next/navigation": { useRouter: () => ({ push: () => {} }) },
    "@/lib/utils-extras": { fmtDateTime: () => "" },
    "@/lib/assignment-scope": {},
    "@/lib/periods": { effectivePeriodStatus: (period) => period.status },
  };
  const compiled = ts.transpileModule(read(path), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.React },
  }).outputText;
  const module = { exports: {} };
  new Function("require", "module", "exports", compiled)((name) => dependencies[name] ?? require(name), module, module.exports);
  const tree = module.exports.default();
  let workflow;
  function visit(node) {
    if (!React.isValidElement(node)) return;
    if (node.type === AssignmentWorkflow) workflow = node.props;
    React.Children.forEach(node.props.children, visit);
    if (node.props.action) visit(node.props.action);
  }
  visit(tree);
  return { calls, updates, workflow, tree };
}

test("Teachers owns saved setup and Assignments owns bulk creation", () => {
  const { workflow, calls } = loadPage();
  assert.ok(workflow);
  assert.equal(workflow.mode, "setups");
  assert.equal(typeof workflow.onLoadContext, "function");
  assert.deepEqual(calls, [], "Rendering Teachers must not read the full roster");
  for (const key of ["teachers", "subjects", "programs", "departments", "periods", "students", "assignments"]) {
    assert.ok(Array.isArray(workflow[key]), `Workflow receives ${key}`);
  }
  const bulk = loadPage({ path: assignmentsPath }).workflow;
  assert.ok(bulk);
  assert.equal(bulk.mode, "bulk");
  assert.match(read(assignmentsPath), /href="\/admin\/teachers" className="btn-secondary"/);
  assert.match(read(assignmentsPath), /openEdit\(assignment\)/);
});

test("opening setup reads periods but not students or generated assignments", async () => {
  const { workflow, calls, updates } = loadPage();
  const periods = await workflow.onLoadContext("setups");
  assert.deepEqual(calls.map((ref) => ref.name), ["evaluationPeriods"]);
  assert.equal(periods[0].id, "period");
  assert.deepEqual(updates, [periods]);
});

test("bulk uses the Assignments page's existing live roster and assignment data", () => {
  const { workflow, calls } = loadPage({ path: assignmentsPath });
  assert.equal(workflow.onLoadContext, undefined);
  for (const key of ["periods", "students", "assignments"]) assert.ok(Array.isArray(workflow[key]));
  assert.deepEqual(calls, []);
  assert.match(read(assignmentsPath), /students=\{students\}/);
  assert.match(read(assignmentsPath), /assignments=\{assigns\}/);
  assert.match(read(assignmentsPath), /where\("role", "==", "student"\)/);
});

test("Teachers setup does not load the school-wide roster even when reopened", async () => {
  const { workflow, calls } = loadPage();
  await workflow.onLoadContext("setups");
  await workflow.onLoadContext("setups");
  assert.deepEqual(calls.map((ref) => ref.name), ["evaluationPeriods", "evaluationPeriods"]);
});

test("a failed setup period load does not fabricate an empty result", async () => {
  const { workflow, updates } = loadPage({ fail: "evaluationPeriods" });
  await assert.rejects(workflow.onLoadContext("setups"), /Unable to load assignment data/);
  assert.deepEqual(updates, []);
});

test("unconfigured Firebase blocks context loading without attempting reads", async () => {
  const { workflow, calls } = loadPage({ configured: false });
  await assert.rejects(workflow.onLoadContext("setups"), /Firebase is not configured/);
  assert.deepEqual(calls, []);
});

function renderControls(mode) {
  const dependencies = {
    "@/components/paginated-table": { PaginatedTable: () => null, TableScroll: () => null },
    "@/components/pagination": { usePagination: (rows) => ({ rows }), Pagination: () => null },
    "@/components/data-table": { Modal: () => null, FormField: "label", inputCls: "" },
    "@/lib/authenticated-fetch": {},
    "@/lib/periods": {},
    "@/lib/teaching-assignments": {},
    "@/lib/utils": {},
  };
  const compiled = ts.transpileModule(read("components/admin/assignment-workflow.tsx"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.React },
  }).outputText;
  const module = { exports: {} };
  new Function("require", "module", "exports", compiled)((name) => dependencies[name] ?? require(name), module, module.exports);
  return renderToStaticMarkup(React.createElement(module.exports.AssignmentWorkflow, {
    mode, teachers: [], subjects: [], programs: [], departments: [], periods: [], students: [], assignments: [],
  }));
}

test("setup-only controls cannot show the Bulk assign button", () => {
  const html = renderControls("setups");
  assert.match(html, /Assignment setup/);
  assert.doesNotMatch(html, /Bulk assign/);
});

test("bulk-only controls cannot show the Assignment setup button", () => {
  const html = renderControls("bulk");
  assert.match(html, /Bulk assign/);
  assert.doesNotMatch(html, /Assignment setup/);
});

test("Add teacher places semester and academic year after expected students and requires an exact initial class", () => {
  const { tree } = loadPage();
  const fields = [];
  function visit(node) {
    if (!React.isValidElement(node)) return;
    if (node.type === "input" || node.type === "select") fields.push(node.props);
    React.Children.forEach(node.props.children, visit);
  }
  visit(tree);
  const expected = fields.findIndex((field) => field.placeholder === "Enter expected number of students");
  const semester = fields.findIndex((field) => field["aria-label"] === "Teacher setup semester");
  const academicYear = fields.findIndex((field) => field["aria-label"] === "Teacher setup academic year");
  assert.ok(expected >= 0 && semester > expected && academicYear > semester);
  assert.equal(fields[expected].min, 1);
  assert.equal(fields[semester].required, true);
  assert.equal(fields[academicYear].pattern, "[0-9]{4}-[0-9]{4}");
  for (const label of ["Teacher setup subject", "Teacher setup program", "Teacher setup year level", "Teacher setup section"]) {
    assert.equal(fields.find((field) => field["aria-label"] === label)?.required, true);
  }
  assert.match(read(teachersPath), /authenticatedFetch\("\/api\/admin\/teachers"/);
  assert.doesNotMatch(read(teachersPath), /await addDoc\(/);
});

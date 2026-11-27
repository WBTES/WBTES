import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import React from "react";
import ts from "typescript";

const require = createRequire(import.meta.url);
const teachersPath = "app/(app)/admin/teachers/page.tsx";
const assignmentsPath = "app/(app)/admin/assignments/page.tsx";
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
function loadPage({ configured = true, fail = "" } = {}) {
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
    react: { ...React, useState: (initial) => [typeof initial === "function" ? initial() : initial, (value) => updates.push(value)], useEffect: () => {} },
    "firebase/firestore": firestore,
    "@/lib/firebase/client": { db: {}, firebaseReady: configured },
    "@/lib/use-programs": { usePrograms: () => ({ programs: [] }) },
    "@/components/data-table": { PageHeader: "page-header", DataTable: "data-table", Modal: "modal", FormField: "form-field", inputCls: "" },
    "@/components/admin/assignment-workflow": { AssignmentWorkflow },
    "@/lib/utils": { formatSubjectLabel: (subject) => subject.name },
    "@/lib/authenticated-fetch": {},
    "@/lib/firebase/assignment-setup-dependencies": {},
  };
  const compiled = ts.transpileModule(read(teachersPath), {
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
  return { calls, updates, workflow };
}

test("setup and bulk workflow is mounted only on Teachers", () => {
  const { workflow, calls } = loadPage();
  assert.ok(workflow);
  assert.equal(typeof workflow.onLoadContext, "function");
  assert.deepEqual(calls, [], "Rendering Teachers must not read the full roster");
  for (const key of ["teachers", "subjects", "programs", "departments", "periods", "students", "assignments"]) {
    assert.ok(Array.isArray(workflow[key]), `Workflow receives ${key}`);
  }
  assert.doesNotMatch(read(assignmentsPath), /<AssignmentWorkflow\b|onClick=\{openNew\}/);
  assert.match(read(assignmentsPath), /href="\/admin\/teachers" className="btn-primary"/);
  assert.match(read(assignmentsPath), /openEdit\(assignment\)/);
});

test("opening setup reads periods but not students or generated assignments", async () => {
  const { workflow, calls, updates } = loadPage();
  const periods = await workflow.onLoadContext("setups");
  assert.deepEqual(calls.map((ref) => ref.name), ["evaluationPeriods"]);
  assert.equal(periods[0].id, "period");
  assert.deepEqual(updates, [periods]);
});

test("opening bulk loads fresh periods, role-filtered students and existing assignments", async () => {
  const { workflow, calls, updates } = loadPage();
  await workflow.onLoadContext("bulk");
  assert.deepEqual(calls.map((ref) => ref.name), ["evaluationPeriods", "users", "teacherAssignments"]);
  assert.deepEqual(calls[1].filters, [{ field: "role", operator: "==", value: "student" }]);
  assert.equal(updates[1][0].uid, "student-uid");
  assert.equal(updates[2][0].id, "assignment");
  assert.equal(updates[2][0].setupId, "existing-setup");
});

test("refresh loads current roster data again rather than reusing a prior review", async () => {
  const { workflow, calls } = loadPage();
  await workflow.onLoadContext("bulk");
  await workflow.onLoadContext("bulk");
  assert.equal(calls.filter((ref) => ref.name === "users").length, 2);
  assert.match(read("components/admin/assignment-workflow.tsx"), /onLoadContext\("bulk"\)/);
});

test("a failed context load cannot publish a partial roster or a fabricated empty result", async () => {
  const { workflow, updates } = loadPage({ fail: "users" });
  await assert.rejects(workflow.onLoadContext("bulk"), /Unable to load assignment data/);
  assert.deepEqual(updates, []);
});

test("unconfigured Firebase blocks context loading without attempting reads", async () => {
  const { workflow, calls } = loadPage({ configured: false });
  await assert.rejects(workflow.onLoadContext("bulk"), /Firebase is not configured/);
  assert.deepEqual(calls, []);
});

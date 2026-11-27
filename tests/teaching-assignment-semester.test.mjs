import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

const source = readFileSync(new URL("../lib/teaching-assignments.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
const module = { exports: {} };
new Function("module", "exports", compiled)(module, module.exports);
const { setupMatchesPeriod } = module.exports;
const first = { semester: "1st", academicYear: "2026-2027", name: "Teacher Evaluation", formId: "shared-form" };
const second = { ...first, semester: "2nd" };
const setups = [
  { id: "daguna-first", teacherId: "daguna", active: true, semester: "1st", academicYear: "2026-2027" },
  { id: "other-second", teacherId: "other", active: true, semester: "2nd", academicYear: "2026-2027" },
  { id: "daguna-old", teacherId: "daguna", active: true, semester: "1st", academicYear: "2025-2026" },
  { id: "inactive", teacherId: "inactive", active: false, semester: "1st", academicYear: "2026-2027" },
];
const available = (period) => setups.filter((setup) => setup.active && setupMatchesPeriod(setup, period));

test("1st semester includes Daguna's configured setup, not 2nd-semester teachers or older academic years", () => {
  assert.deepEqual(available(first).map((setup) => setup.id), ["daguna-first"]);
});

test("switching to 2nd semester switches the selectable teacher setups", () => {
  assert.deepEqual(available(second).map((setup) => setup.id), ["other-second"]);
  assert.equal(setupMatchesPeriod(setups[0], second), false);
});

test("a reusable question form or period name cannot override the configured semester", () => {
  assert.equal(setupMatchesPeriod(setups[0], { ...second, name: "1st semester", formId: "shared-form" }), false);
  assert.equal(setupMatchesPeriod(setups[0], { ...first, name: "Custom evaluation", formId: "different-form" }), true);
});

test("missing, blank or invalid legacy semester fields never become a match", () => {
  for (const fields of [
    {}, { semester: "", academicYear: "" }, { semester: "unknown", academicYear: "2026-2027" },
    { semester: "1st", academicYear: "" }, { semester: "1st", academicYear: "2026-2028" },
    { semester: "1st", academicYear: "2026 / 2027" },
  ]) assert.equal(setupMatchesPeriod(fields, fields), false);
});

test("Summer remains an independent supported semester", () => {
  const summer = { ...first, semester: "summer" };
  assert.equal(setupMatchesPeriod({ ...setups[0], semester: "summer" }, summer), true);
  assert.equal(setupMatchesPeriod(setups[0], summer), false);
});

test("changing the bulk period clears selected setups and reviewed student rosters", () => {
  const source = readFileSync(new URL("../components/admin/assignment-workflow.tsx", import.meta.url), "utf8");
  const ast = ts.createSourceFile("workflow.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let select;
  function visit(node) {
    if (ts.isJsxOpeningElement(node) && node.tagName.getText(ast) === "select"
      && node.attributes.properties.some((prop) => ts.isJsxAttribute(prop) && prop.name.getText(ast) === "aria-label"
        && prop.initializer && ts.isStringLiteral(prop.initializer) && prop.initializer.text === "Bulk evaluation period")) select = node;
    ts.forEachChild(node, visit);
  }
  visit(ast);
  assert.ok(select);
  const handler = select.attributes.properties.find((prop) => ts.isJsxAttribute(prop) && prop.name.getText(ast) === "onChange").getText(ast);
  assert.match(handler, /setSelected\(new Set\(\)\)/);
  assert.match(handler, /setReviewed\(\{\}\)/);
  assert.match(source, /setup\.active && period && setupMatchesPeriod\(setup, period\)/);
});

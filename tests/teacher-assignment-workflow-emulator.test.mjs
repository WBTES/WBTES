import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { initializeApp, deleteApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import ts from "typescript";

assert.match(
  process.env.FIRESTORE_EMULATOR_HOST ?? "",
  /^(127\.0\.0\.1|localhost):\d+$/,
  "Use only the local Firestore emulator.",
);
const app = initializeApp(
  { projectId: "demo-wbtes" },
  "assignment-workflow-tests",
);
const db = getFirestore(app);
const require = createRequire(import.meta.url);
after(() => deleteApp(app));
class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
function load(path, deps = {}) {
  const source = readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText;
  const module = { exports: {} };
  new Function("require", "module", "exports", compiled)(
    (id) => deps[id] ?? require(id),
    module,
    module.exports,
  );
  return module.exports;
}
const deps = {
  "server-only": {},
  "@/lib/firebase/admin": { adminDb: db },
  "@/lib/server/require-admin": {
    ApiError,
    requireAdmin: async (request) => {
      if (request.headers.get("test-role") !== "admin")
        throw new ApiError(403, "Forbidden");
      return { uid: "admin", email: "admin@example.test" };
    },
  },
  "@/lib/server/audit": { writeAuditLog: async () => {} },
};
deps["@/lib/server/api-response"] = load("lib/server/api-response.ts", {
  ...deps,
  "@/lib/firebase/firestore-error": load("lib/firebase/firestore-error.ts"),
});
deps["@/lib/teaching-assignments"] = load("lib/teaching-assignments.ts");
deps["@/lib/periods"] = load("lib/periods.ts");
deps["@/lib/server/assignment-setups"] = load(
  "lib/server/assignment-setups.ts",
  deps,
);
const setups = load("app/api/admin/assignment-setups/route.ts", deps);
const bulk = load("app/api/admin/assignments/bulk/route.ts", deps);
const teacherCreate = load("app/api/admin/teachers/route.ts", deps);
const form = {
  teacherId: "teacher",
  subjectId: "subject",
  semester: "1st",
  academicYear: "2026-2027",
  programId: "bsit",
  yearLevel: "3rd",
  section: "A",
  expectedStudents: 200,
  active: true,
};
const request = (path, body, method = "POST", role = "admin") =>
  new Request(`http://local${path}`, {
    method,
    headers: { "Content-Type": "application/json", "test-role": role },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
async function save(changes = {}) {
  const response = await setups.POST(
    request("/api/admin/assignment-setups", { ...form, ...changes }),
  );
  assert.equal(
    response.status,
    201,
    JSON.stringify(await response.clone().json()),
  );
  const { id } = await response.json();
  return {
    ...(await db.collection("teacherAssignmentSetups").doc(id).get()).data(),
    id,
  };
}
async function selection(setup) {
  const records = await db
    .collection("users")
    .where("role", "==", "student")
    .get();
  return {
    id: setup.id,
    updatedAt: setup.updatedAt,
    studentIds: records.docs
      .filter((doc) =>
        deps["@/lib/teaching-assignments"].studentMatchesSetup(
          { ...doc.data(), uid: doc.id },
          setup,
        ),
      )
      .map((doc) => doc.id),
  };
}
const createBulk = (selected, periodId = "period", role = "admin") =>
  bulk.POST(
    request(
      "/api/admin/assignments/bulk",
      { periodId, setups: selected },
      "POST",
      role,
    ),
  );
beforeEach(async () => {
  for (const name of [
    "teacherAssignmentSetups",
    "teacherAssignments",
    "users",
    "teachers",
    "departments",
    "subjects",
    "programs",
    "evaluationPeriods",
    "evaluationQuestions",
    "evaluationCompletions",
    "evaluations",
    "notifications",
    "activityLogs",
  ])
    await db.recursiveDelete(db.collection(name));
  await db.collection("departments").doc("dept").set({ name: "CABAIT", code: "CABAIT" });
  await db
    .collection("teachers")
    .doc("teacher")
    .set({
      displayName: "Teacher One",
      departmentId: "dept",
      subjectIds: ["subject", "other-subject"],
      programIds: ["bsit"],
      yearLevels: ["3rd", "4th"],
      sections: ["A", "B"],
      status: "active",
      expectedStudents: 999,
    });
  await db
    .collection("subjects")
    .doc("subject")
    .set({ name: "Subject One", departmentId: "dept" });
  await db
    .collection("subjects")
    .doc("other-subject")
    .set({ name: "Subject Two", departmentId: "dept" });
  await db
    .collection("programs")
    .doc("bsit")
    .set({ code: "BSIT", status: "active", departmentId: "dept" });
  await db
    .collection("evaluationPeriods")
    .doc("period")
    .set({
      semester: "1st",
      academicYear: "2026-2027",
      status: "open",
      startDate: Date.now() - 60000,
      endDate: Date.now() + 3600000,
    });
  const batch = db.batch();
  for (let index = 0; index < 4; index++)
    batch.set(db.collection("users").doc(`student-${index}`), {
      role: "student",
      status: "active",
      departmentId: "dept",
      programId: "bsit",
      yearLevel: "3rd",
      section: "A",
      displayName: `Student ${index}`,
    });
  await batch.commit();
});

test("saved setup CRUD preserves semester and class, prevents duplicates and supports unused identity edits", async () => {
  const setup = await save();
  assert.equal(
    (
      await setups.GET(
        request("/api/admin/assignment-setups", undefined, "GET"),
      )
    ).status,
    200,
  );
  assert.equal(
    (
      await setups.POST(
        request("/api/admin/assignment-setups", { ...form, section: "a" }),
      )
    ).status,
    409,
  );
  const edited = await setups.PATCH(
    request(
      "/api/admin/assignment-setups",
      { ...setup, subjectId: "other-subject", expectedStudents: 83 },
      "PATCH",
    ),
  );
  assert.equal(edited.status, 200);
  const newId = (await edited.json()).id;
  assert.notEqual(newId, setup.id);
  assert.equal(
    (await db.collection("teacherAssignmentSetups").doc(setup.id).get()).exists,
    false,
  );
  assert.equal(
    (await db.collection("teacherAssignmentSetups").doc(newId).get()).data()
      .expectedStudents,
    83,
  );
  assert.equal(
    (
      await setups.DELETE(
        request(
          `/api/admin/assignment-setups?id=${newId}`,
          undefined,
          "DELETE",
        ),
      )
    ).status,
    200,
  );
});

test("bulk links four real accounts to expected 200; four completions leave 196 pending", async () => {
  const setup = await save();
  const response = await createBulk([await selection(setup)]);
  assert.equal(
    response.status,
    200,
    JSON.stringify(await response.clone().json()),
  );
  const assignmentDoc = (await db.collection("teacherAssignments").get())
    .docs[0];
  const assignment = assignmentDoc.data();
  assert.equal(assignment.studentIds.length, 4);
  assert.equal(assignment.targetStudentCount, 200);
  for (const studentId of assignment.studentIds)
    await db
      .collection("evaluationCompletions")
      .doc(`${studentId}_${assignmentDoc.id}`)
      .set({ studentId, assignmentId: assignmentDoc.id });
  const completions = await db
    .collection("evaluationCompletions")
    .where("assignmentId", "==", assignmentDoc.id)
    .get();
  assert.equal(assignment.targetStudentCount - completions.size, 196);
  assert.deepEqual(assignment.programIds, ["bsit"]);
  assert.deepEqual(assignment.yearLevels, ["3rd"]);
  assert.deepEqual(assignment.sections, ["A"]);
});

test("an expected count never truncates the matching roster or defaults to one student", async () => {
  const batch = db.batch();
  for (let index = 4; index < 83; index++)
    batch.set(db.collection("users").doc(`student-${index}`), {
      role: "student",
      status: "active",
      departmentId: "dept",
      programId: "bsit",
      yearLevel: "3rd",
      section: "a",
    });
  await batch.commit();
  const setup = await save({ expectedStudents: 2 });
  assert.equal((await createBulk([await selection(setup)])).status, 200);
  const data = (await db.collection("teacherAssignments").get()).docs[0].data();
  assert.equal(data.studentIds.length, 83);
  assert.equal(data.targetStudentCount, 83);
});

test("semesters, academic years, programs, years and sections are not mixed", async () => {
  const setupA = await save();
  const setupB = await save({ section: "B" });
  await db
    .collection("users")
    .doc("section-b")
    .set({
      role: "student",
      status: "active",
      departmentId: "dept",
      programId: "bsit",
      yearLevel: "3rd",
      section: "B",
    });
  await db
    .collection("users")
    .doc("year-four")
    .set({
      role: "student",
      status: "active",
      departmentId: "dept",
      programId: "bsit",
      yearLevel: "4th",
      section: "A",
    });
  await db
    .collection("users")
    .doc("other-program")
    .set({
      role: "student",
      status: "active",
      departmentId: "dept",
      programId: "other",
      yearLevel: "3rd",
      section: "A",
    });
  await db
    .collection("users")
    .doc("disabled")
    .set({
      role: "student",
      status: "disabled",
      departmentId: "dept",
      programId: "bsit",
      yearLevel: "3rd",
      section: "A",
    });
  const wrongSemester = await save({ semester: "2nd" });
  const wrongYear = await save({ academicYear: "2027-2028" });
  for (const wrong of [wrongSemester, wrongYear])
    assert.equal((await createBulk([await selection(wrong)])).status, 409);
  assert.equal(
    (await createBulk([await selection(setupA), await selection(setupB)]))
      .status,
    200,
  );
  const assignments = (
    await db.collection("teacherAssignments").get()
  ).docs.map((doc) => doc.data());
  assert.deepEqual(
    assignments.map((row) => row.studentIds.length).sort(),
    [1, 4],
  );
  assert.equal(
    assignments.some(
      (row) =>
        row.studentIds.includes("other-program") ||
        row.studentIds.includes("year-four") ||
        row.studentIds.includes("disabled"),
    ),
    false,
  );
});

test("bulk creation rejects unreviewed or stale student rosters and stale setup versions without partial writes", async () => {
  const setup = await save();
  const reviewed = await selection(setup);
  assert.equal(
    (
      await createBulk([
        { ...reviewed, studentIds: reviewed.studentIds.slice(0, 1) },
      ])
    ).status,
    409,
  );
  assert.equal((await createBulk([{ ...reviewed, updatedAt: 0 }])).status, 409);
  await db
    .collection("users")
    .doc("student-new")
    .set({
      role: "student",
      status: "active",
      departmentId: "dept",
      programId: "bsit",
      yearLevel: "3rd",
      section: "A",
    });
  assert.equal((await createBulk([reviewed])).status, 409);
  assert.equal((await db.collection("teacherAssignments").get()).size, 0);
});

test("concurrent bulk retries create exactly one assignment for the same setup and period", async () => {
  const setup = await save();
  const reviewed = await selection(setup);
  const responses = await Promise.all([
    createBulk([reviewed]),
    createBulk([reviewed]),
  ]);
  for (const response of responses)
    assert.equal(
      response.status,
      200,
      JSON.stringify(await response.clone().json()),
    );
  assert.equal((await db.collection("teacherAssignments").get()).size, 1);
  assert.deepEqual(
    (await Promise.all(responses.map((response) => response.json())))
      .map((result) => result.created)
      .sort(),
    [0, 1],
  );
});

test("closed and expired periods, inactive setups and removed teacher subjects cannot create assignments", async () => {
  const setup = await save();
  const reviewed = await selection(setup);
  for (const state of [
    { status: "closed" },
    { status: "open", endDate: Date.now() - 1000 },
  ]) {
    await db.collection("evaluationPeriods").doc("period").update(state);
    assert.equal((await createBulk([reviewed])).status, 409);
  }
  await db
    .collection("evaluationPeriods")
    .doc("period")
    .update({ status: "open", endDate: Date.now() + 60000 });
  await db
    .collection("teacherAssignmentSetups")
    .doc(setup.id)
    .update({ active: false });
  assert.equal((await createBulk([reviewed])).status, 409);
  await db
    .collection("teacherAssignmentSetups")
    .doc(setup.id)
    .update({ active: true });
  await db.collection("teachers").doc("teacher").update({ subjectIds: [] });
  assert.equal((await createBulk([reviewed])).status, 400);
  assert.equal((await db.collection("teacherAssignments").get()).size, 0);
});

test("used setup scope stays immutable, count edits are future-only and deletion keeps historical assignments", async () => {
  const setup = await save();
  await createBulk([await selection(setup)]);
  assert.equal(
    (
      await setups.PATCH(
        request(
          "/api/admin/assignment-setups",
          { ...setup, section: "B" },
          "PATCH",
        ),
      )
    ).status,
    409,
  );
  assert.equal(
    (
      await setups.PATCH(
        request(
          "/api/admin/assignment-setups",
          { ...setup, expectedStudents: 83 },
          "PATCH",
        ),
      )
    ).status,
    200,
  );
  assert.equal(
    (await db.collection("teacherAssignments").get()).docs[0].data()
      .targetStudentCount,
    200,
  );
  assert.equal(
    (
      await setups.DELETE(
        request(
          `/api/admin/assignment-setups?id=${setup.id}`,
          undefined,
          "DELETE",
        ),
      )
    ).status,
    200,
  );
  assert.equal((await db.collection("teacherAssignments").get()).size, 1);
});

test("broad legacy assignments prevent overlapping new setups rather than duplicating student tasks", async () => {
  const setup = await save();
  await db
    .collection("teacherAssignments")
    .doc("legacy")
    .set({
      teacherId: "teacher",
      subjectId: "subject",
      periodId: "period",
      departmentId: "dept",
      studentIds: ["student-0"],
    });
  assert.equal((await createBulk([await selection(setup)])).status, 409);
});

test("empty class rosters can be reviewed and assigned for future registrations without fake student identities", async () => {
  const setup = await save({ section: "B", expectedStudents: 43 });
  assert.equal((await createBulk([await selection(setup)])).status, 200);
  const assignment = (
    await db.collection("teacherAssignments").get()
  ).docs[0].data();
  assert.deepEqual(assignment.studentIds, []);
  assert.equal(assignment.targetStudentCount, 43);
});

test("only admin can create, read, edit, delete setups or bulk-create assignments", async () => {
  for (const role of ["student", "hr", "department_head", ""]) {
    assert.equal(
      (
        await setups.POST(
          request("/api/admin/assignment-setups", form, "POST", role),
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await setups.GET(
          request("/api/admin/assignment-setups", undefined, "GET", role),
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await setups.PATCH(
          request("/api/admin/assignment-setups", form, "PATCH", role),
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await setups.DELETE(
          request(
            "/api/admin/assignment-setups?id=missing",
            undefined,
            "DELETE",
            role,
          ),
        )
      ).status,
      403,
    );
    assert.equal((await createBulk([], "period", role)).status, 403);
  }
});

test("future student registration and teacher synchronization respect the saved class, not broad teacher profile scope", async () => {
  const setup = await save();
  await createBulk([await selection(setup)]);
  const scope = load("lib/assignment-scope.ts");
  const sync = load("lib/server/assignment-sync.ts", {
    ...deps,
    "@/lib/assignment-scope": scope,
  });
  const source = {
    role: "student",
    status: "active",
    departmentId: "dept",
    programId: "bsit",
    yearLevel: "3rd",
    section: "A",
  };
  for (const student of [
    { ...source, uid: "new-a" },
    { ...source, uid: "new-b", section: "B" },
    { ...source, uid: "new-year", yearLevel: "4th" },
  ]) {
    await db.collection("users").doc(student.uid).set(student);
    await sync.synchronizeStudentAssignments(student);
  }
  await sync.synchronizeTeacherAssignments("teacher");
  const assignment = (
    await db.collection("teacherAssignments").get()
  ).docs[0].data();
  assert.ok(assignment.studentIds.includes("new-a"));
  assert.equal(assignment.studentIds.includes("new-b"), false);
  assert.equal(assignment.studentIds.includes("new-year"), false);
  assert.deepEqual(assignment.sections, ["A"]);
  assert.equal(assignment.targetStudentCount, 200);
});

test("students can submit a new configured assignment, while other sections are denied and answers stay anonymous", async () => {
  const setup = await save();
  const other = await save({ subjectId: "other-subject" });
  await createBulk([await selection(setup), await selection(other)]);
  const assigned = await db
    .collection("teacherAssignments")
    .where("studentIds", "array-contains", "student-0")
    .get();
  assert.equal(assigned.size, 2);
  const assignmentId = assigned.docs[0].id;
  await db
    .collection("evaluationQuestions")
    .doc("q")
    .set({
      type: "rating",
      text: "Explains lessons clearly",
      active: true,
      required: true,
      order: 1,
      scopeType: "all",
      scaleMin: 1,
      scaleMax: 5,
    });
  await db
    .collection("evaluationPeriods")
    .doc("period")
    .update({ questionIds: ["q"] });
  let profile = {
    ...(await db.collection("users").doc("student-0").get()).data(),
    email: "shared@example.test",
  };
  const submit = load("app/api/evaluations/submit/route.ts", {
    ...deps,
    "@/lib/server/require-admin": {
      ApiError,
      requireRole: async () => ({ decoded: { uid: "student-0" }, profile }),
    },
    "@/lib/evaluation-questions": load("lib/evaluation-questions.ts"),
    "@/lib/email/smtp": { isSmtpConfigured: () => false },
  });
  profile = { ...profile, section: "B" };
  const body = { assignmentId, answers: { q: 5 }, comment: "Clear lessons" };
  assert.equal(
    (await submit.POST(request("/api/evaluations/submit", body))).status,
    403,
  );
  profile = { ...profile, section: " a " };
  const response = await submit.POST(request("/api/evaluations/submit", body));
  assert.equal(
    response.status,
    200,
    JSON.stringify(await response.clone().json()),
  );
  assert.equal(
    (await submit.POST(request("/api/evaluations/submit", body))).status,
    409,
  );
  assert.equal(
    (
      await submit.POST(
        request("/api/evaluations/submit", {
          ...body,
          assignmentId: assigned.docs[1].id,
        }),
      )
    ).status,
    200,
  );
  const answer = (await db.collection("evaluations").get()).docs[0].data();
  assert.equal(answer.averageScore, 5);
  assert.equal(answer.comment, "Clear lessons");
  assert.equal(Object.hasOwn(answer, "studentId"), false);
  assert.equal(Object.hasOwn(answer, "email"), false);
});

test("invalid setup fields and academic scopes fail without creating partial configuration records", async () => {
  for (const change of [
    { expectedStudents: 0 },
    { expectedStudents: 1.5 },
    { expectedStudents: 10001 },
    { academicYear: "2026-2028" },
    { semester: "wrong" },
    { section: "" },
    { yearLevel: "5th" },
    { subjectId: "missing" },
    { programId: "missing" },
  ]) {
    const response = await setups.POST(
      request("/api/admin/assignment-setups", { ...form, ...change }),
    );
    assert.equal(
      response.status,
      400,
      JSON.stringify(await response.clone().json()),
    );
  }
  assert.equal((await db.collection("teacherAssignmentSetups").get()).size, 0);
});

function teacherCreation() {
  return {
    creationId: "b4730be7-c76f-49ee-b9bb-1ca7c8e965d1",
    teacher: {
      displayName: "New Teacher", email: "teacher@example.test", employeeId: "EMP-1",
      departmentId: "dept", subjectIds: ["subject", "other-subject"], programIds: ["bsit"],
      yearLevels: ["3rd", "4th"], sections: ["A", "B"], status: "active", expectedStudents: 83,
    },
    setup: { subjectId: "subject", programId: "bsit", yearLevel: "3rd", section: "A", semester: "1st", academicYear: "2026-2027" },
  };
}
const createTeacher = (body = teacherCreation(), role = "admin") =>
  teacherCreate.POST(request("/api/admin/teachers", body, "POST", role));

test("Add teacher atomically saves the initial semester setup and it is ready for matching bulk assignment", async () => {
  const body = teacherCreation();
  const response = await createTeacher(body);
  assert.equal(response.status, 201, JSON.stringify(await response.clone().json()));
  const result = await response.json();
  assert.equal(result.id, body.creationId);
  const teacher = (await db.collection("teachers").doc(result.id).get()).data();
  assert.equal(teacher.displayName, "New Teacher");
  assert.equal(teacher.expectedStudents, 83);
  assert.equal(Object.hasOwn(teacher, "semester"), false, "Semester belongs to the class setup, not the whole teacher");
  const saved = await db.collection("teacherAssignmentSetups").doc(result.setupId).get();
  const setup = { ...saved.data(), id: saved.id };
  assert.equal(setup.semester, "1st");
  assert.equal(setup.academicYear, "2026-2027");
  assert.equal(setup.teacherId, result.id);
  assert.equal(setup.expectedStudents, 83);
  assert.equal((await db.collection("teacherAssignmentSetups").get()).size, 1, "Broad profile selections must not create a Cartesian product of classes");
  const created = await createBulk([await selection(setup)]);
  assert.equal(created.status, 200, JSON.stringify(await created.clone().json()));
  const assignment = (await db.collection("teacherAssignments").get()).docs[0].data();
  assert.equal(assignment.teacherId, result.id);
  assert.deepEqual(assignment.studentIds.sort(), ["student-0", "student-1", "student-2", "student-3"]);
  assert.equal(assignment.targetStudentCount, 83);
});

test("concurrent saves and lost-response retries create one teacher and one initial setup", async () => {
  const statuses = await Promise.all(Array.from({ length: 3 }, async () => (await createTeacher()).status));
  assert.deepEqual(statuses.sort(), [200, 200, 201]);
  assert.equal((await db.collection("teachers").get()).size, 2);
  assert.equal((await db.collection("teacherAssignmentSetups").get()).size, 1);
  const changed = teacherCreation(); changed.teacher.displayName = "Different content";
  assert.equal((await createTeacher(changed)).status, 409);
  assert.equal((await db.collection("teachers").doc(changed.creationId).get()).data().displayName, "New Teacher");
});

test("invalid Add teacher semester, class and profile data never leaves a partial teacher or setup", async () => {
  const mutations = [
    (body) => body.setup.semester = "wrong",
    (body) => body.setup.academicYear = "2026-2028",
    (body) => body.setup.academicYear = "",
    (body) => body.setup.section = "",
    (body) => body.setup.section = "C",
    (body) => body.setup.yearLevel = "2nd",
    (body) => body.setup.subjectId = "missing",
    (body) => body.setup.programId = "missing",
    (body) => body.teacher.expectedStudents = 0,
    (body) => body.teacher.expectedStudents = true,
    (body) => body.teacher.expectedStudents = 10001,
    (body) => body.teacher.expectedStudents = 1.5,
    (body) => body.teacher.email = "invalid",
    (body) => body.teacher.subjectIds = ["missing"],
    (body) => body.teacher.subjectIds = ["subject", "subject"],
    (body) => body.teacher.programIds = [],
    (body) => body.teacher.yearLevels = ["5th"],
    (body) => body.teacher.departmentId = "missing",
    (body) => body.teacher.departmentId = "invalid/path/id",
    (body) => body.creationId = "bad/id",
  ];
  for (const mutate of mutations) {
    const body = teacherCreation(); mutate(body);
    const response = await createTeacher(body);
    assert.equal(response.status, 400, JSON.stringify(await response.clone().json()));
  }
  assert.equal((await db.collection("teachers").get()).size, 1);
  assert.equal((await db.collection("teacherAssignmentSetups").get()).size, 0);
});

test("Add teacher validates every selected department reference before writing either record", async () => {
  await db.collection("subjects").doc("other-subject").update({ departmentId: "other" });
  assert.equal((await createTeacher()).status, 400);
  await db.collection("subjects").doc("other-subject").update({ departmentId: "dept" });
  await db.collection("programs").doc("bsit").update({ status: "inactive" });
  assert.equal((await createTeacher()).status, 400);
  assert.equal((await db.collection("teachers").get()).size, 1);
  assert.equal((await db.collection("teacherAssignmentSetups").get()).size, 0);
});

test("an inactive teacher gets an inactive initial setup without changing existing records", async () => {
  const body = teacherCreation(); body.teacher.status = "inactive";
  const response = await createTeacher(body);
  assert.equal(response.status, 201);
  const result = await response.json();
  assert.equal((await db.collection("teachers").doc(result.id).get()).data().status, "inactive");
  const setup = { ...(await db.collection("teacherAssignmentSetups").doc(result.setupId).get()).data(), id: result.setupId };
  assert.equal(setup.active, false);
  assert.equal((await createBulk([await selection(setup)])).status, 409);
  assert.equal((await db.collection("teacherAssignments").get()).size, 0);
});

test("only administrators can save teachers with an initial setup and unknown payload fields are discarded", async () => {
  for (const role of ["student", "hr", "department_head"]) assert.equal((await createTeacher(teacherCreation(), role)).status, 403);
  assert.equal((await db.collection("teacherAssignmentSetups").get()).size, 0);
  const body = teacherCreation(); body.teacher.role = "admin"; body.teacher.createdAt = -1; body.setup.teacherId = "teacher"; body.setup.expectedStudents = 999;
  const response = await createTeacher(body); assert.equal(response.status, 201);
  const { id, setupId } = await response.json();
  const teacher = (await db.collection("teachers").doc(id).get()).data();
  const setup = (await db.collection("teacherAssignmentSetups").doc(setupId).get()).data();
  assert.equal(teacher.role, undefined);
  assert.ok(teacher.createdAt > 0);
  assert.equal(setup.teacherId, id);
  assert.equal(setup.expectedStudents, 83);
});

test("Daguna assigned to 1st semester cannot be mixed with 2nd-semester teachers in bulk assignment", async () => {
  const body = teacherCreation(); body.teacher.displayName = "Ma'am Daguna";
  const response = await createTeacher(body); assert.equal(response.status, 201);
  const { id, setupId } = await response.json();
  const daguna = { ...(await db.collection("teacherAssignmentSetups").doc(setupId).get()).data(), id: setupId };
  const other = await save({ semester: "2nd" });
  const mixed = await createBulk([await selection(daguna), await selection(other)]);
  assert.equal(mixed.status, 409);
  assert.equal((await db.collection("teacherAssignments").get()).size, 0, "A rejected mixed-semester batch must not partially assign Daguna");
  assert.equal((await createBulk([await selection(daguna)])).status, 200);
  const firstSemester = await db.collection("teacherAssignments").where("periodId", "==", "period").get();
  assert.deepEqual(firstSemester.docs.map((doc) => doc.data().teacherId), [id]);
  await db.collection("evaluationPeriods").doc("second-period").set({
    semester: "2nd", academicYear: "2026-2027", status: "open", startDate: Date.now() - 60000, endDate: Date.now() + 3600000,
  });
  assert.equal((await createBulk([await selection(daguna)], "second-period")).status, 409);
  assert.equal((await createBulk([await selection(other)], "second-period")).status, 200);
  const secondSemester = await db.collection("teacherAssignments").where("periodId", "==", "second-period").get();
  assert.deepEqual(secondSemester.docs.map((doc) => doc.data().teacherId), ["teacher"]);
});

"use client";

import * as React from "react";
import { Plus } from "lucide-react";
import { AssignmentWorkflow } from "@/components/admin/assignment-workflow";
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  updateDoc,
  where,
} from "firebase/firestore";

import {
  DataTable,
  FormField,
  inputCls,
  Modal,
  PageHeader,
} from "@/components/data-table";
import { formatSubjectLabel } from "@/lib/utils";
import { db, firebaseReady } from "@/lib/firebase/client";
import { usePrograms } from "@/lib/use-programs";
import { assertNoSavedAssignmentSetups } from "@/lib/firebase/assignment-setup-dependencies";
import {
  authenticatedFetch,
  readApiResponse,
  recordActivity,
} from "@/lib/authenticated-fetch";
import type {
  Department,
  EvaluationPeriod,
  Subject,
  Teacher,
} from "@/lib/types";
import toast from "react-hot-toast";

const YEAR_LEVELS = ["1st", "2nd", "3rd", "4th"];

type TeacherForm = {
  displayName: string;
  email: string;
  employeeId: string;
  departmentId: string;
  subjectIds: string[];
  programIds: string[];
  yearLevels: string[];
  sections: string;
  status: "active" | "inactive";
  expectedStudents: string;
  semester: EvaluationPeriod["semester"];
  academicYear: string;
  setupSubjectId: string;
  setupProgramId: string;
  setupYearLevel: string;
  setupSection: string;
};

const createEmptyForm = (): TeacherForm => ({
  displayName: "",
  email: "",
  employeeId: "",
  departmentId: "",
  subjectIds: [],
  programIds: [],
  yearLevels: [],
  sections: "",
  status: "active",
  expectedStudents: "",
  semester: "1st",
  academicYear: "",
  setupSubjectId: "",
  setupProgramId: "",
  setupYearLevel: "",
  setupSection: "",
});

export default function AdminTeachersPage() {
  const { programs } = usePrograms();

  const [teachers, setTeachers] = React.useState<Teacher[]>([]);
  const [departments, setDepartments] = React.useState<Department[]>([]);
  const [subjects, setSubjects] = React.useState<Subject[]>([]);
  const [periods, setPeriods] = React.useState<EvaluationPeriod[]>([]);
  const [open, setOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<Teacher | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [form, setForm] = React.useState<TeacherForm>(createEmptyForm);
  const [creationId, setCreationId] = React.useState("");

  React.useEffect(() => {
    if (!firebaseReady) return;

    const teacherUnsubscribe = onSnapshot(
      query(collection(db, "teachers"), orderBy("displayName")),
      (snapshot) => {
        setTeachers(
          snapshot.docs.map(
            (item) =>
              ({
                id: item.id,
                ...item.data(),
              }) as Teacher
          )
        );
      },
      (error) => {
        console.error("Error loading teachers:", error);
        toast.error("Could not load teachers.");
      }
    );

    const departmentUnsubscribe = onSnapshot(
      query(collection(db, "departments"), orderBy("name")),
      (snapshot) => {
        setDepartments(
          snapshot.docs.map(
            (item) =>
              ({
                id: item.id,
                ...item.data(),
              }) as Department
          )
        );
      },
      (error) => {
        console.error("Error loading departments:", error);
        toast.error("Could not load departments.");
      }
    );

    const subjectUnsubscribe = onSnapshot(
      query(collection(db, "subjects"), orderBy("name")),
      (snapshot) => {
        setSubjects(
          snapshot.docs.map(
            (item) =>
              ({
                id: item.id,
                ...item.data(),
              }) as Subject
          )
        );
      },
      (error) => {
        console.error("Error loading subjects:", error);
        toast.error("Could not load subjects.");
      }
    );

    return () => {
      teacherUnsubscribe();
      departmentUnsubscribe();
      subjectUnsubscribe();
    };
  }, []);

  const loadAssignmentContext = async () => {
    if (!firebaseReady) throw new Error("Firebase is not configured.");
    const periodSnapshot = await getDocs(collection(db, "evaluationPeriods"));
    const availablePeriods = periodSnapshot.docs.map((item) => ({
      ...item.data(),
      id: item.id,
    })) as EvaluationPeriod[];
    setPeriods(availablePeriods);
    return availablePeriods;
  };

  const resetScope = (departmentId: string) => ({
    departmentId,
    subjectIds: [] as string[],
    programIds: programs
      .filter(
        (program) =>
          program.departmentId === departmentId &&
          program.status === "active"
      )
      .map((program) => program.id),
  });

  const openNew = () => {
    const departmentId = departments[0]?.id ?? "";

    setEditing(null);
    setCreationId(crypto.randomUUID());
    setForm({
      ...createEmptyForm(),
      ...resetScope(departmentId),
      yearLevels: YEAR_LEVELS.slice(),
    });
    setOpen(true);
  };

  const openEdit = (teacher: Teacher) => {
    setEditing(teacher);

    setForm({
      ...createEmptyForm(),
      displayName: teacher.displayName ?? "",
      email: teacher.email ?? "",
      employeeId: teacher.employeeId ?? "",
      departmentId: teacher.departmentId ?? "",
      subjectIds: teacher.subjectIds ?? [],
      programIds:
        teacher.programIds ??
        programs
          .filter(
            (program) => program.departmentId === teacher.departmentId
          )
          .map((program) => program.id),
      yearLevels: teacher.yearLevels ?? YEAR_LEVELS.slice(),
      sections: (teacher.sections ?? []).join(", "),
      status: teacher.status === "inactive" ? "inactive" : "active",
      expectedStudents: String(
        (teacher as Teacher & { expectedStudents?: number })
          .expectedStudents ?? 0
      ),
    });

    setOpen(true);
  };

  const save = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (loading) return;

    if (!firebaseReady) {
      toast.error("Firebase is not configured.");
      return;
    }

    if (!form.departmentId) {
      toast.error("Please select a department.");
      return;
    }

    if (form.subjectIds.length === 0 || form.programIds.length === 0) {
      toast.error("Assign at least one subject and one program.");
      return;
    }

    const expectedStudents = Number(form.expectedStudents);

    if (
      form.expectedStudents.trim() === "" ||
      !Number.isSafeInteger(expectedStudents) ||
      expectedStudents < (editing ? 0 : 1) || (!editing && expectedStudents > 10000)
    ) {
      toast.error(
        editing ? "Expected Number of Students must be a whole number of 0 or greater."
          : "Expected students must be a whole number between 1 and 10000."
      );
      return;
    }

    if (!form.displayName.trim()) {
      toast.error("Please enter the teacher's full name.");
      return;
    }

    setLoading(true);

    try {
      const payload = {
        displayName: form.displayName.trim(),
        email: form.email.trim(),
        employeeId: form.employeeId.trim(),
        departmentId: form.departmentId,
        subjectIds: form.subjectIds,
        programIds: form.programIds,
        yearLevels: form.yearLevels,
        sections: form.sections
          .split(",")
          .map((section) => section.trim())
          .filter(Boolean),
        status: form.status,
        expectedStudents,
        updatedAt: Date.now(),
      };

      let teacherId = editing?.id ?? "";

      if (editing) {
        await updateDoc(doc(db, "teachers", editing.id), payload);

        const response = await authenticatedFetch(
          "/api/admin/teachers/sync",
          {
            method: "POST",
            body: JSON.stringify({ teacherId: editing.id }),
          }
        );

        const result = await readApiResponse<{
          assignmentsUpdated: number;
          studentLinks: number;
        }>(response);

        toast.success(
          result.assignmentsUpdated > 0
            ? `Teacher updated and ${result.assignmentsUpdated} assignment${
                result.assignmentsUpdated === 1 ? "" : "s"
              } synchronized`
            : "Teacher updated"
        );
      } else {
        const response = await authenticatedFetch("/api/admin/teachers", {
          method: "POST",
          body: JSON.stringify({
            creationId,
            teacher: payload,
            setup: {
              semester: form.semester,
              academicYear: form.academicYear,
              subjectId: form.setupSubjectId || (form.subjectIds.length === 1 ? form.subjectIds[0] : ""),
              programId: form.setupProgramId || (form.programIds.length === 1 ? form.programIds[0] : ""),
              yearLevel: form.setupYearLevel || (form.yearLevels.length === 1 ? form.yearLevels[0] : ""),
              section: form.setupSection,
            },
          }),
        });
        const result = await readApiResponse<{ id: string; setupId: string }>(response);
        teacherId = result.id;
        toast.success("Teacher and assignment setup created");
      }

      if (editing) void recordActivity(
        "teacher_updated",
        {
          teacherId,
          departmentId: form.departmentId,
          expectedStudents,
        }
      );

      setOpen(false);
    } catch (error) {
      console.error("Error saving teacher:", error);

      toast.error(
        error instanceof Error
          ? error.message
          : "Teacher could not be saved."
      );
    } finally {
      setLoading(false);
    }
  };

  const remove = async (teacher: Teacher) => {
    if (!firebaseReady) {
      toast.error("Firebase is not configured.");
      return;
    }

    if (!confirm(`Delete ${teacher.displayName}?`)) return;

    try {
      await assertNoSavedAssignmentSetups("teacherId", teacher.id);
      const [assignments, evaluations, reports] = await Promise.all([
        getDocs(
          query(
            collection(db, "teacherAssignments"),
            where("teacherId", "==", teacher.id)
          )
        ),
        getDocs(
          query(
            collection(db, "evaluations"),
            where("teacherId", "==", teacher.id)
          )
        ),
        getDocs(
          query(
            collection(db, "performanceReports"),
            where("teacherId", "==", teacher.id)
          )
        ),
      ]);

      if (
        !assignments.empty ||
        !evaluations.empty ||
        !reports.empty
      ) {
        throw new Error(
          "This teacher has evaluation history. Set the record inactive to preserve reports."
        );
      }

      await deleteDoc(doc(db, "teachers", teacher.id));

      void recordActivity("teacher_deleted", {
        teacherId: teacher.id,
      });

      toast.success("Teacher deleted");
    } catch (error) {
      console.error("Error deleting teacher:", error);

      toast.error(
        error instanceof Error
          ? error.message
          : "Teacher deletion failed."
      );
    }
  };

  const departmentSubjects = subjects.filter(
    (subject) => subject.departmentId === form.departmentId
  );

  const departmentPrograms = programs.filter(
    (program) => program.departmentId === form.departmentId
  );

  return (
    <div>
      <PageHeader
        title="Teachers"
        description="Teacher records and semester-based class assignments."
        action={
          <>
            <AssignmentWorkflow
              mode="setups"
              teachers={teachers}
              subjects={subjects}
              programs={programs}
              departments={departments}
              periods={periods}
              students={[]}
              assignments={[]}
              onLoadContext={loadAssignmentContext}
            />
            <button onClick={openNew} className="btn-primary">
              <Plus className="h-4 w-4" />
              Add teacher
            </button>
          </>
        }
      />

      <DataTable
        label="Teachers"
        rows={teachers}
        searchKeys={[
          "displayName",
          "email",
          "employeeId",
          "status",
        ]}
        columns={[
          {
            key: "displayName",
            label: "Name",
            className: "min-w-[12rem]",
          },
          {
            key: "employeeId",
            label: "Employee ID",
            render: (row) => (row as Teacher).employeeId || "—",
          },
          {
            key: "departmentId",
            label: "Department",
            render: (row) =>
              departments.find(
                (item) => item.id === (row as Teacher).departmentId
              )?.name ?? "—",
          },
          {
            key: "subjectIds",
            label: "Subjects",
            className: "w-[24rem] min-w-[18rem] max-w-[28rem]",
            render: (row) => {
              const names = ((row as Teacher).subjectIds ?? [])
                .map((id) =>
                  subjects.find((subject) => subject.id === id)
                )
                .filter(
                  (subject): subject is Subject => Boolean(subject)
                )
                .map(formatSubjectLabel)
                .filter(Boolean);

              return names.length ? names.join(", ") : "No subjects";
            },
          },
          {
            key: "programIds",
            label: "Programs",
            className: "min-w-[10rem] max-w-[16rem]",
            render: (row) =>
              (row as Teacher).programIds
                ?.map(
                  (id) =>
                    programs.find((program) => program.id === id)?.code
                )
                .filter(Boolean)
                .join(", ") || "—",
          },
          {
            key: "expectedStudents",
            label: "Expected students",
            className: "min-w-[8rem] text-center",
            render: (row) => {
              const teacher = row as Teacher & {
                expectedStudents?: number;
              };

              return (
                teacher.expectedStudents ?? 0
              ).toLocaleString();
            },
          },
          {
            key: "status",
            label: "Status",
            render: (row) =>
              (row as Teacher).status ?? "active",
          },
        ]}
        onEdit={openEdit}
        onDelete={remove}
        empty="No teachers yet"
      />

      <Modal
        open={open}
        onClose={() => {
          if (!loading) setOpen(false);
        }}
        title={editing ? "Edit teacher" : "Add teacher"}
        size="lg"
      >
        <form onSubmit={save} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Full name">
              <input
                required
                value={form.displayName}
                onChange={(event) =>
                  setForm({
                    ...form,
                    displayName: event.target.value,
                  })
                }
                className={inputCls}
              />
            </FormField>

            <FormField label="Employee ID">
              <input
                value={form.employeeId}
                onChange={(event) =>
                  setForm({
                    ...form,
                    employeeId: event.target.value,
                  })
                }
                className={inputCls}
              />
            </FormField>
          </div>

          <FormField
            label="Email"
            hint="Record and notification address only; teachers do not receive login accounts."
          >
            <input
              type="email"
              value={form.email}
              onChange={(event) =>
                setForm({
                  ...form,
                  email: event.target.value,
                })
              }
              className={inputCls}
            />
          </FormField>

          <FormField
            label="Expected Number of Students"
            hint="Enter the expected number of students assigned to this teacher."
          >
            <input
              type="number"
              min={editing ? 0 : 1}
              max={editing ? undefined : 10000}
              step="1"
              required
              inputMode="numeric"
              value={form.expectedStudents}
              onChange={(event) =>
                setForm({
                  ...form,
                  expectedStudents: event.target.value,
                })
              }
              placeholder="Enter expected number of students"
              className={inputCls}
            />
          </FormField>

          {!editing && <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Semester">
              <select aria-label="Teacher setup semester" required value={form.semester}
                onChange={(event) => setForm({ ...form, semester: event.target.value as TeacherForm["semester"] })} className={inputCls}>
                <option value="1st">1st semester</option>
                <option value="2nd">2nd semester</option>
                <option value="summer">Summer</option>
              </select>
            </FormField>
            <FormField label="Academic year">
              <input aria-label="Teacher setup academic year" required pattern="[0-9]{4}-[0-9]{4}" placeholder="2026-2027"
                value={form.academicYear} onChange={(event) => setForm({ ...form, academicYear: event.target.value })} className={inputCls} />
            </FormField>
          </div>}

          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Department">
              <select
                required
                value={form.departmentId}
                onChange={(event) =>
                  setForm({
                    ...form,
                    ...resetScope(event.target.value),
                    setupSubjectId: "",
                    setupProgramId: "",
                  })
                }
                className={inputCls}
              >
                <option value="">Select department</option>
                {departments.map((department) => (
                  <option
                    key={department.id}
                    value={department.id}
                  >
                    {department.code} - {department.name}
                  </option>
                ))}
              </select>
            </FormField>

            <FormField label="Status">
              <select
                value={form.status}
                onChange={(event) =>
                  setForm({
                    ...form,
                    status: event.target.value as
                      | "active"
                      | "inactive",
                  })
                }
                className={inputCls}
              >
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </FormField>
          </div>

          <CheckList
            label="Assigned subjects"
            values={form.subjectIds}
            options={departmentSubjects.map((subject) => ({
              id: subject.id,
              label: formatSubjectLabel(subject),
            }))}
            onChange={(subjectIds) =>
              setForm({
                ...form,
                subjectIds,
                setupSubjectId: subjectIds.includes(form.setupSubjectId) ? form.setupSubjectId : "",
              })
            }
          />

          <CheckList
            label="Assigned Programs"
            values={form.programIds}
            options={departmentPrograms.filter((program) => editing || program.status === "active").map((program) => ({
              id: program.id,
              label: `${program.code} - ${program.name}`,
            }))}
            onChange={(programIds) =>
              setForm({
                ...form,
                programIds,
                setupProgramId: programIds.includes(form.setupProgramId) ? form.setupProgramId : "",
              })
            }
          />

          <CheckList
            label="Assigned year levels"
            values={form.yearLevels}
            options={YEAR_LEVELS.slice().map((year) => ({
              id: year,
              label: `${year} year`,
            }))}
            onChange={(yearLevels) =>
              setForm({
                ...form,
                yearLevels,
                setupYearLevel: yearLevels.includes(form.setupYearLevel) ? form.setupYearLevel : "",
              })
            }
          />

          <FormField
            label="Assigned sections"
            hint="Comma-separated. Leave blank to allow every section in the selected programs."
          >
            <input
              value={form.sections}
              onChange={(event) =>
                setForm({
                  ...form,
                  sections: event.target.value,
                })
              }
              placeholder="A, B, C"
              className={inputCls}
            />
          </FormField>

          {!editing && <fieldset className="border-t border-slate-200 pt-4 dark:border-slate-800">
            <legend className="px-1 text-sm font-semibold">Initial assignment setup</legend>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label="Subject">
                <select aria-label="Teacher setup subject" required className={inputCls}
                  value={form.setupSubjectId || (form.subjectIds.length === 1 ? form.subjectIds[0] : "")}
                  onChange={(event) => setForm({ ...form, setupSubjectId: event.target.value })}>
                  <option value="">Select subject</option>
                  {departmentSubjects.filter((item) => form.subjectIds.includes(item.id)).map((item) =>
                    <option key={item.id} value={item.id}>{formatSubjectLabel(item)}</option>)}
                </select>
              </FormField>
              <FormField label="Program">
                <select aria-label="Teacher setup program" required className={inputCls}
                  value={form.setupProgramId || (form.programIds.length === 1 ? form.programIds[0] : "")}
                  onChange={(event) => setForm({ ...form, setupProgramId: event.target.value })}>
                  <option value="">Select program</option>
                  {departmentPrograms.filter((item) => form.programIds.includes(item.id) && item.status === "active").map((item) =>
                    <option key={item.id} value={item.id}>{item.code}</option>)}
                </select>
              </FormField>
              <FormField label="Year level">
                <select aria-label="Teacher setup year level" required className={inputCls}
                  value={form.setupYearLevel || (form.yearLevels.length === 1 ? form.yearLevels[0] : "")}
                  onChange={(event) => setForm({ ...form, setupYearLevel: event.target.value })}>
                  <option value="">Select year</option>
                  {form.yearLevels.map((year) => <option key={year} value={year}>{year}</option>)}
                </select>
              </FormField>
              <FormField label="Section">
                <input aria-label="Teacher setup section" required maxLength={100} list="teacher-initial-sections"
                  value={form.setupSection} onChange={(event) => setForm({ ...form, setupSection: event.target.value })} className={inputCls} />
                <datalist id="teacher-initial-sections">
                  {form.sections.split(",").map((section) => section.trim()).filter(Boolean).map((section) =>
                    <option key={section} value={section} />)}
                </datalist>
              </FormField>
            </div>
          </fieldset>}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setOpen(false)}
              disabled={loading}
              className="btn-secondary"
            >
              Cancel
            </button>

            <button
              type="submit"
              disabled={loading}
              className="btn-primary"
            >
              {loading
                ? "Saving..."
                : editing
                  ? "Save changes"
                  : "Save teacher"}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

function CheckList({
  label,
  values,
  options,
  onChange,
}: {
  label: string;
  values: string[];
  options: Array<{ id: string; label: string }>;
  onChange: (values: string[]) => void;
}) {
  return (
    <fieldset>
      <legend className="sr-only">{label}</legend>

      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-medium">{label}</p>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() =>
              onChange(options.map((option) => option.id))
            }
            disabled={options.length === 0}
            className="rounded-md px-2 py-1 text-xs font-semibold text-brand-700 hover:bg-brand-50 disabled:opacity-50 dark:text-brand-300 dark:hover:bg-brand-500/10"
          >
            Select all
          </button>

          <button
            type="button"
            onClick={() => onChange([])}
            disabled={values.length === 0}
            className="rounded-md px-2 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-100 disabled:opacity-50 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            Clear
          </button>
        </div>
      </div>

      <div className="mt-2 grid max-h-44 gap-2 overflow-auto rounded-lg border border-slate-200 p-3 dark:border-slate-800 sm:grid-cols-2">
        {options.length === 0 ? (
          <p className="text-sm text-slate-500">
            No matching records are available.
          </p>
        ) : (
          options.map((option) => (
            <label
              key={option.id}
              className="flex items-start gap-2 text-sm"
            >
              <input
                type="checkbox"
                checked={values.includes(option.id)}
                onChange={(event) =>
                  onChange(
                    event.target.checked
                      ? [...values, option.id]
                      : values.filter(
                          (value) => value !== option.id
                        )
                  )
                }
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-600"
              />

              <span>{option.label}</span>
            </label>
          ))
        )}
      </div>
    </fieldset>
  );
}







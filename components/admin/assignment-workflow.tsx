"use client";

import { PaginatedTable, TableScroll } from "@/components/paginated-table";
import { Pagination, usePagination } from "@/components/pagination";

import * as React from "react";
import {
  ArrowLeft,
  CheckCircle2,
  Eye,
  Pencil,
  Plus,
  RefreshCw,
  Settings2,
  Trash2,
  UsersRound,
} from "lucide-react";
import { FormField, inputCls, Modal } from "@/components/data-table";
import { authenticatedFetch, readApiResponse } from "@/lib/authenticated-fetch";
import { effectivePeriodStatus } from "@/lib/periods";
import {
  assignmentOverlapsSetup,
  sameStudentRoster,
  setupIssue,
  setupMatchesPeriod,
  studentMatchesSetup,
} from "@/lib/teaching-assignments";
import { formatSubjectLabel } from "@/lib/utils";
import type {
  AppUser,
  Department,
  EvaluationPeriod,
  Program,
  Subject,
  Teacher,
  TeacherAssignment,
  TeacherAssignmentSetup,
} from "@/lib/types";
import toast from "react-hot-toast";

type Props = {
  teachers: Teacher[];
  subjects: Subject[];
  programs: Program[];
  departments: Department[];
  periods: EvaluationPeriod[];
  students: AppUser[];
  assignments: TeacherAssignment[];
  mode?: "setups" | "bulk" | "all";
  onLoadContext?: (panel: "setups" | "bulk") => Promise<EvaluationPeriod[]>;
};
type Form = Pick<
  TeacherAssignmentSetup,
  | "teacherId"
  | "subjectId"
  | "semester"
  | "academicYear"
  | "programId"
  | "yearLevel"
  | "section"
  | "expectedStudents"
  | "active"
>;

export function AssignmentWorkflow({
  teachers,
  subjects,
  programs,
  departments,
  periods,
  students,
  assignments,
  mode = "all",
  onLoadContext,
}: Props) {
  const [panel, setPanel] = React.useState<"setups" | "bulk" | null>(null);
  const [setups, setSetups] = React.useState<TeacherAssignmentSetup[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const [editing, setEditing] = React.useState<
    TeacherAssignmentSetup | "new" | null
  >(null);
  const [periodId, setPeriodId] = React.useState("");
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [reviewed, setReviewed] = React.useState<Record<string, string[]>>({});
  const [reviewId, setReviewId] = React.useState("");
  const [search, setSearch] = React.useState("");
  const [filter, setFilter] = React.useState({
    programId: "",
    yearLevel: "",
    section: "",
  });
  const emptyForm = (): Form => ({
    teacherId: "",
    subjectId: "",
    semester: periods[0]?.semester ?? "1st",
    academicYear: periods[0]?.academicYear ?? "",
    programId: "",
    yearLevel: "",
    section: "",
    expectedStudents: 1,
    active: true,
  });
  const [form, setForm] = React.useState<Form>(emptyForm);
  const teacherName = (id: string) =>
    teachers.find((item) => item.id === id)?.displayName ??
    "Teacher unavailable";
  const subjectName = (id: string) => {
    const subject = subjects.find((item) => item.id === id);
    return subject ? formatSubjectLabel(subject) : "Subject unavailable";
  };
  const className = (setup: TeacherAssignmentSetup) =>
    `${programs.find((item) => item.id === setup.programId)?.code ?? "Program unavailable"} / ${setup.yearLevel} / ${setup.section}`;
  const selectedTeacher = teachers.find((item) => item.id === form.teacherId);
  const availableSubjects = subjects.filter(
    (item) =>
      selectedTeacher?.subjectIds?.includes(item.id) &&
      item.departmentId === selectedTeacher.departmentId,
  );
  const availablePrograms = programs.filter(
    (item) =>
      item.status === "active" &&
      item.departmentId === selectedTeacher?.departmentId &&
      (!selectedTeacher.programIds?.length ||
        selectedTeacher.programIds.includes(item.id)),
  );
  const years = selectedTeacher?.yearLevels?.length
    ? selectedTeacher.yearLevels
    : ["1st", "2nd", "3rd", "4th"];
  const period = periods.find((item) => item.id === periodId);
  const periodAvailable = period && effectivePeriodStatus(period) !== "closed";

  const reload = async () => {
    const response = await authenticatedFetch("/api/admin/assignment-setups");
    const data = await readApiResponse<{ setups: TeacherAssignmentSetup[] }>(
      response,
    );
    setSetups(
      data.setups.sort(
        (a, b) =>
          teacherName(a.teacherId).localeCompare(teacherName(b.teacherId)) ||
          a.section.localeCompare(b.section),
      ),
    );
  };
  const openPanel = async (next: "setups" | "bulk") => {
    setPanel(next);
    setEditing(null);
    setSelected(new Set());
    setReviewed({});
    setReviewId("");
    setSearch("");
    setFilter({ programId: "", yearLevel: "", section: "" });
    setPeriodId("");
    setLoading(true);
    setError("");
    try {
      const [availablePeriods] = await Promise.all([
        onLoadContext ? onLoadContext(next) : Promise.resolve(periods),
        reload(),
      ]);
      setPeriodId(
        availablePeriods.find((item) => effectivePeriodStatus(item) !== "closed")?.id ??
          "",
      );
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Setups could not be loaded.",
      );
    } finally {
      setLoading(false);
    }
  };
  const refreshBulk = async () => {
    setLoading(true);
    setError("");
    setSelected(new Set());
    setReviewed({});
    try {
      const [availablePeriods] = await Promise.all([
        onLoadContext ? onLoadContext("bulk") : Promise.resolve(periods),
        reload(),
      ]);
      if (!availablePeriods.some(
        (item) => item.id === periodId && effectivePeriodStatus(item) !== "closed",
      )) {
        setPeriodId(
          availablePeriods.find((item) => effectivePeriodStatus(item) !== "closed")?.id ?? "",
        );
      }
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Setups could not be refreshed.",
      );
    } finally {
      setLoading(false);
    }
  };
  const saveSetup = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      const response = await authenticatedFetch(
        "/api/admin/assignment-setups",
        {
          method: editing === "new" ? "POST" : "PATCH",
          body: JSON.stringify({
            ...form,
            ...(editing && editing !== "new" ? { id: editing.id } : {}),
          }),
        },
      );
      await readApiResponse(response);
      await reload();
      setEditing(null);
      toast.success("Teacher assignment setup saved");
    } catch (failure) {
      toast.error(
        failure instanceof Error
          ? failure.message
          : "Setup could not be saved.",
      );
    } finally {
      setBusy(false);
    }
  };
  const removeSetup = async (setup: TeacherAssignmentSetup) => {
    if (
      !window.confirm(
        `Delete the saved setup for ${teacherName(setup.teacherId)} - ${className(setup)}? Existing evaluation assignments will be kept.`,
      )
    )
      return;
    setBusy(true);
    try {
      const response = await authenticatedFetch(
        `/api/admin/assignment-setups?id=${encodeURIComponent(setup.id)}`,
        { method: "DELETE" },
      );
      await readApiResponse(response);
      await reload();
      toast.success("Saved setup deleted; existing assignments were kept");
    } catch (failure) {
      toast.error(
        failure instanceof Error
          ? failure.message
          : "Setup could not be deleted.",
      );
    } finally {
      setBusy(false);
    }
  };

  const matchingRows = setups
    .filter(
      (setup) => setup.active && period && setupMatchesPeriod(setup, period),
    )
    .map((setup) => {
      const issue = setupIssue(
        setup,
        teachers.find((item) => item.id === setup.teacherId),
        subjects.find((item) => item.id === setup.subjectId),
        programs.find((item) => item.id === setup.programId),
      );
      const duplicate = assignments.some(
        (assignment) =>
          assignment.periodId === periodId &&
          assignmentOverlapsSetup(assignment, setup),
      );
      const roster = students
        .filter((student) => studentMatchesSetup(student, setup))
        .sort((a, b) => a.displayName.localeCompare(b.displayName));
      const isReviewed = Boolean(
        reviewed[setup.id] &&
        sameStudentRoster(
          reviewed[setup.id],
          roster.map((student) => student.uid),
        ),
      );
      return {
        setup,
        issue: duplicate ? "Already assigned" : issue,
        roster,
        isReviewed,
      };
    });
  const rows = matchingRows.filter(
    ({ setup }) =>
      (!filter.programId || setup.programId === filter.programId) &&
      (!filter.yearLevel || setup.yearLevel === filter.yearLevel) &&
      (!filter.section || setup.section === filter.section),
  );
  const selectedRows = matchingRows.filter((row) => selected.has(row.setup.id));
  const bulkPagination = usePagination(rows, JSON.stringify([periodId, filter]));
  const review = matchingRows.find((row) => row.setup.id === reviewId);
  const reviewStudents =
    review?.roster.filter((student) =>
      `${student.displayName} ${student.studentNumber ?? ""}`
        .toLowerCase()
        .includes(search.toLowerCase()),
    ) ?? [];
  const createBulk = async () => {
    if (
      !periodAvailable ||
      !selectedRows.length ||
      selectedRows.some((row) => row.issue || !row.isReviewed)
    )
      return;
    setBusy(true);
    try {
      const response = await authenticatedFetch("/api/admin/assignments/bulk", {
        method: "POST",
        body: JSON.stringify({
          periodId,
          setups: selectedRows.map((row) => ({
            id: row.setup.id,
            studentIds: reviewed[row.setup.id],
            updatedAt: row.setup.updatedAt,
          })),
        }),
      });
      const result = await readApiResponse<{
        created: number;
        alreadyCreated: number;
      }>(response);
      toast.success(
        `${result.created} assignment(s) created${result.alreadyCreated ? `; ${result.alreadyCreated} already existed` : ""}`,
      );
      setPanel(null);
    } catch (failure) {
      toast.error(
        failure instanceof Error
          ? failure.message
          : "Bulk assignments could not be created.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {mode !== "bulk" && <button
        type="button"
        onClick={() => void openPanel("setups")}
        disabled={loading || busy}
        className="btn-secondary"
      >
        <Settings2 className="h-4 w-4" /> Assignment setup
      </button>}
      {mode !== "setups" && <button
        type="button"
        onClick={() => void openPanel("bulk")}
        disabled={loading || busy}
        className="btn-secondary"
      >
        <UsersRound className="h-4 w-4" /> Bulk assign
      </button>}
      <Modal
        open={panel === "setups"}
        onClose={() => !busy && setPanel(null)}
        title={
          editing
            ? "Teacher assignment setup"
            : "Saved teacher assignment setups"
        }
        size="lg"
      >
        {loading ? (
          <p role="status">Loading saved setups...</p>
        ) : error ? (
          <p role="alert" className="text-rose-600">
            {error}
          </p>
        ) : editing ? (
          <form onSubmit={saveSetup} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label="Teacher">
                <select
                  required
                  aria-label="Setup teacher"
                  className={inputCls}
                  value={form.teacherId}
                  onChange={(event) =>
                    setForm({
                      ...form,
                      teacherId: event.target.value,
                      subjectId: "",
                      programId: "",
                      yearLevel: "",
                      section: "",
                    })
                  }
                >
                  <option value="">Select teacher</option>
                  {teachers
                    .filter((item) => item.status !== "inactive")
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.displayName}
                      </option>
                    ))}
                </select>
              </FormField>
              <FormField label="Subject">
                <select
                  required
                  aria-label="Setup subject"
                  className={inputCls}
                  value={form.subjectId}
                  onChange={(event) =>
                    setForm({ ...form, subjectId: event.target.value })
                  }
                >
                  <option value="">Select subject</option>
                  {availableSubjects.map((item) => (
                    <option key={item.id} value={item.id}>
                      {formatSubjectLabel(item)}
                    </option>
                  ))}
                </select>
              </FormField>
              <FormField label="Semester">
                <select
                  aria-label="Setup semester"
                  className={inputCls}
                  value={form.semester}
                  onChange={(event) =>
                    setForm({
                      ...form,
                      semester: event.target.value as Form["semester"],
                    })
                  }
                >
                  <option value="1st">1st semester</option>
                  <option value="2nd">2nd semester</option>
                  <option value="summer">Summer</option>
                </select>
              </FormField>
              <FormField label="Academic year">
                <input
                  required
                  aria-label="Setup academic year"
                  pattern="[0-9]{4}-[0-9]{4}"
                  placeholder="2026-2027"
                  className={inputCls}
                  value={form.academicYear}
                  onChange={(event) =>
                    setForm({ ...form, academicYear: event.target.value })
                  }
                />
              </FormField>
              <FormField label="Expected students">
                <input
                  required
                  aria-label="Setup expected students"
                  type="number"
                  min={1}
                  max={10000}
                  className={inputCls}
                  value={form.expectedStudents}
                  onChange={(event) =>
                    setForm({
                      ...form,
                      expectedStudents: Number(event.target.value),
                    })
                  }
                />
              </FormField>
              <FormField label="Program">
                <select
                  required
                  aria-label="Setup program"
                  className={inputCls}
                  value={form.programId}
                  onChange={(event) =>
                    setForm({ ...form, programId: event.target.value })
                  }
                >
                  <option value="">Select program</option>
                  {availablePrograms.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.code}
                    </option>
                  ))}
                </select>
              </FormField>
              <FormField label="Year level">
                <select
                  required
                  aria-label="Setup year level"
                  className={inputCls}
                  value={form.yearLevel}
                  onChange={(event) =>
                    setForm({ ...form, yearLevel: event.target.value })
                  }
                >
                  <option value="">Select year</option>
                  {years.map((year) => (
                    <option key={year} value={year}>
                      {year}
                    </option>
                  ))}
                </select>
              </FormField>
              <FormField label="Section">
                <input
                  required
                  aria-label="Setup section"
                  maxLength={100}
                  list="setup-sections"
                  className={inputCls}
                  value={form.section}
                  onChange={(event) =>
                    setForm({ ...form, section: event.target.value })
                  }
                />
                <datalist id="setup-sections">
                  {selectedTeacher?.sections?.map((section) => (
                    <option key={section} value={section} />
                  ))}
                </datalist>
              </FormField>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={form.active}
                onChange={(event) =>
                  setForm({ ...form, active: event.target.checked })
                }
              />{" "}
              Active setup
            </label>
            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setEditing(null)}
                className="btn-secondary"
              >
                Cancel
              </button>
              <button type="submit" disabled={busy} className="btn-primary">
                {busy ? "Saving..." : "Save setup"}
              </button>
            </div>
          </form>
        ) : (
          <div className="space-y-4">
            <div className="flex justify-end">
              <button
                type="button"
                className="btn-primary"
                onClick={() => {
                  setEditing("new");
                  setForm(emptyForm());
                }}
              >
                <Plus className="h-4 w-4" /> New setup
              </button>
            </div>
            <PaginatedTable rows={setups} label="Saved setups">
{(pageRows) => (
<table className="w-full min-w-[640px] text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800">
                    <th className="p-2">Teacher / Subject</th>
                    <th className="p-2">Semester / Class</th>
                    <th className="p-2">Expected</th>
                    <th className="p-2">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {setups.length === 0 ? (
                    <tr>
                      <td
                        colSpan={4}
                        className="p-6 text-center text-slate-500"
                      >
                        No saved setups yet.
                      </td>
                    </tr>
                  ) : (
                    pageRows.map((setup) => (
                      <tr
                        key={setup.id}
                        className="border-b border-slate-200 dark:border-slate-800"
                      >
                        <td className="p-2">
                          <p className="font-medium">
                            {teacherName(setup.teacherId)}
                          </p>
                          <p>{subjectName(setup.subjectId)}</p>
                          <p className="text-xs text-slate-500">
                            {
                              departments.find(
                                (item) => item.id === setup.departmentId,
                              )?.name
                            }
                          </p>
                        </td>
                        <td className="p-2">
                          <p>
                            {setup.semester} / {setup.academicYear}
                          </p>
                          <p>{className(setup)}</p>
                          {!setup.active && (
                            <span className="text-xs text-amber-600">
                              Inactive
                            </span>
                          )}
                        </td>
                        <td className="p-2">{setup.expectedStudents}</td>
                        <td className="p-2">
                          <div className="flex gap-1">
                            <button
                              type="button"
                              title="Edit setup"
                              aria-label={`Edit setup ${teacherName(setup.teacherId)} ${setup.section}`}
                              disabled={busy}
                              onClick={() => {
                                setEditing(setup);
                                setForm(setup);
                              }}
                              className="rounded-md p-2 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              <Pencil className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              title="Delete setup"
                              aria-label={`Delete setup ${teacherName(setup.teacherId)} ${setup.section}`}
                              disabled={busy}
                              onClick={() => void removeSetup(setup)}
                              className="rounded-md p-2 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
)}
</PaginatedTable>
          </div>
        )}
      </Modal>
      <Modal
        open={panel === "bulk"}
        onClose={() => !busy && setPanel(null)}
        title={review ? "Review matching students" : "Bulk assign saved setups"}
        size="lg"
      >
        {!review && (
          <div className="mb-3 flex justify-end">
            <button
              type="button"
              title="Refresh saved setups"
              onClick={() => void refreshBulk()}
              disabled={loading || busy}
              className="inline-flex items-center gap-1 text-sm text-brand-600 dark:text-blue-300"
            >
              <RefreshCw className="h-4 w-4" /> Refresh
            </button>
          </div>
        )}
        {loading ? (
          <p role="status">Loading saved setups...</p>
        ) : error ? (
          <p role="alert" className="text-rose-600">
            {error}
          </p>
        ) : review ? (
          <div className="space-y-4">
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setReviewId("")}
            >
              <ArrowLeft className="h-4 w-4" /> Back to setups
            </button>
            <div>
              <p className="font-semibold">
                {teacherName(review.setup.teacherId)} /{" "}
                {subjectName(review.setup.subjectId)}
              </p>
              <p className="text-sm text-slate-500">
                {className(review.setup)} / {review.roster.length} registered /{" "}
                {Math.max(review.setup.expectedStudents, review.roster.length)}{" "}
                expected
              </p>
            </div>
            <input
              aria-label="Search matching students"
              className={inputCls}
              placeholder="Search name or School ID"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            <PaginatedTable rows={reviewStudents} label="Matching students" resetKey={search}>
{(pageRows) => (
<table className="w-full min-w-[440px] text-left text-sm">
                <thead>
                  <tr>
                    <th className="p-2">Student</th>
                    <th className="p-2">School ID</th>
                    <th className="p-2">Class</th>
                  </tr>
                </thead>
                <tbody>
                  {reviewStudents.length ? (
                    pageRows.map((student) => (
                      <tr
                        key={student.uid}
                        className="border-t border-slate-200 dark:border-slate-800"
                      >
                        <td className="p-2">{student.displayName}</td>
                        <td className="p-2">
                          {student.studentNumber || "Not provided"}
                        </td>
                        <td className="p-2">{className(review.setup)}</td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td
                        colSpan={3}
                        className="p-6 text-center text-slate-500"
                      >
                        {search
                          ? "No matching students."
                          : "No registered student accounts match this class yet."}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
)}
</PaginatedTable>
            <div className="flex justify-end">
              <button
                type="button"
                className="btn-primary"
                onClick={() => {
                  setReviewed((current) => ({
                    ...current,
                    [review.setup.id]: review.roster.map(
                      (student) => student.uid,
                    ),
                  }));
                  setReviewId("");
                }}
              >
                <CheckCircle2 className="h-4 w-4" /> Confirm roster (
                {review.roster.length})
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <FormField label="Evaluation semester / period">
              <select
                aria-label="Bulk evaluation period"
                className={inputCls}
                value={periodId}
                onChange={(event) => {
                  setPeriodId(event.target.value);
                  setSelected(new Set());
                  setReviewed({});
                }}
              >
                <option value="">Select evaluation period</option>
                {periods
                  .filter((item) => effectivePeriodStatus(item) !== "closed")
                  .map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name} / {item.semester} / {item.academicYear} (
                      {item.status})
                    </option>
                  ))}
              </select>
            </FormField>
            <div className="grid gap-3 sm:grid-cols-3">
              <select
                aria-label="Filter setups by program"
                className={inputCls}
                value={filter.programId}
                onChange={(event) =>
                  setFilter({ ...filter, programId: event.target.value })
                }
              >
                <option value="">All programs</option>
                {programs.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.code}
                  </option>
                ))}
              </select>
              <select
                aria-label="Filter setups by year"
                className={inputCls}
                value={filter.yearLevel}
                onChange={(event) =>
                  setFilter({ ...filter, yearLevel: event.target.value })
                }
              >
                <option value="">All years</option>
                {["1st", "2nd", "3rd", "4th"].map((year) => (
                  <option key={year}>{year}</option>
                ))}
              </select>
              <select
                aria-label="Filter setups by section"
                className={inputCls}
                value={filter.section}
                onChange={(event) =>
                  setFilter({ ...filter, section: event.target.value })
                }
              >
                <option value="">All sections</option>
                {[...new Set(matchingRows.map((row) => row.setup.section))]
                  .sort()
                  .map((section) => (
                    <option key={section}>{section}</option>
                  ))}
              </select>
            </div>
            <div className="flex items-center justify-between gap-2 text-sm">
              <span>{selectedRows.length} selected</span>
              <button
                type="button"
                className="font-semibold text-brand-600 dark:text-blue-300"
                onClick={() =>
                  setSelected(
                    new Set(
                      rows
                        .filter((row) => !row.issue)
                        .map((row) => row.setup.id),
                    ),
                  )
                }
              >
                Select all matching
              </button>
            </div>
            <div className="max-h-[42vh] overflow-y-auto sm:hidden">
              {rows.length ? (
                bulkPagination.rows.map((row) => (
                  <div
                    key={row.setup.id}
                    className="border-t border-slate-200 py-3 dark:border-slate-800"
                  >
                    <label className="flex items-start gap-3">
                      <input
                        type="checkbox"
                        className="mt-1 h-4 w-4 shrink-0"
                        aria-label={`Select ${teacherName(row.setup.teacherId)} ${className(row.setup)}`}
                        disabled={Boolean(row.issue) || !periodAvailable}
                        checked={selected.has(row.setup.id)}
                        onChange={(event) =>
                          setSelected((current) => {
                            const next = new Set(current);
                            if (event.target.checked) next.add(row.setup.id);
                            else next.delete(row.setup.id);
                            return next;
                          })
                        }
                      />
                      <span className="min-w-0 break-words text-sm">
                        <span className="block font-medium">
                          {teacherName(row.setup.teacherId)}
                        </span>
                        <span className="block">
                          {subjectName(row.setup.subjectId)}
                        </span>
                        <span className="block text-slate-500">
                          {className(row.setup)}
                        </span>
                      </span>
                    </label>
                    <div className="ml-7 mt-2 flex flex-wrap items-center justify-between gap-2 text-sm">
                      <span>
                        {row.roster.length} registered /{" "}
                        {Math.max(
                          row.setup.expectedStudents,
                          row.roster.length,
                        )}{" "}
                        expected
                      </span>
                      <button
                        type="button"
                        disabled={Boolean(row.issue)}
                        onClick={() => {
                          setReviewId(row.setup.id);
                          setSearch("");
                        }}
                        className="inline-flex items-center gap-1 text-brand-600 dark:text-blue-300"
                      >
                        <Eye className="h-4 w-4" />{" "}
                        {row.isReviewed ? "Reviewed" : "Review students"}
                      </button>
                    </div>
                    {row.issue && (
                      <p className="ml-7 mt-1 text-xs text-amber-600 dark:text-amber-400">
                        {row.issue}
                      </p>
                    )}
                  </div>
                ))
              ) : (
                <p className="p-4 text-center text-sm text-slate-500">
                  No active saved setups match this semester, academic year, and
                  filters.
                </p>
              )}
            </div>
            <TableScroll label="Saved setup selection" className="hidden max-h-[42vh] sm:block">
              <table className="w-full min-w-[650px] text-left text-sm">
                <thead>
                  <tr>
                    <th className="p-2">Select</th>
                    <th className="p-2">Teacher / Subject</th>
                    <th className="p-2">Class</th>
                    <th className="p-2">Registered / Expected</th>
                    <th className="p-2">Roster</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.length ? (
                    bulkPagination.rows.map((row) => (
                      <tr
                        key={row.setup.id}
                        className="border-t border-slate-200 dark:border-slate-800"
                      >
                        <td className="p-2">
                          <input
                            type="checkbox"
                            aria-label={`Select ${teacherName(row.setup.teacherId)} ${className(row.setup)}`}
                            disabled={Boolean(row.issue) || !periodAvailable}
                            checked={selected.has(row.setup.id)}
                            onChange={(event) =>
                              setSelected((current) => {
                                const next = new Set(current);
                                if (event.target.checked)
                                  next.add(row.setup.id);
                                else next.delete(row.setup.id);
                                return next;
                              })
                            }
                          />
                        </td>
                        <td className="p-2">
                          <p className="font-medium">
                            {teacherName(row.setup.teacherId)}
                          </p>
                          <p>{subjectName(row.setup.subjectId)}</p>
                          {row.issue && (
                            <p className="text-xs text-amber-600 dark:text-amber-400">
                              {row.issue}
                            </p>
                          )}
                        </td>
                        <td className="p-2">{className(row.setup)}</td>
                        <td className="p-2">
                          {row.roster.length} /{" "}
                          {Math.max(
                            row.setup.expectedStudents,
                            row.roster.length,
                          )}
                        </td>
                        <td className="p-2">
                          <button
                            type="button"
                            disabled={Boolean(row.issue)}
                            onClick={() => {
                              setReviewId(row.setup.id);
                              setSearch("");
                            }}
                            className="inline-flex items-center gap-1 text-brand-600 dark:text-blue-300"
                          >
                            <Eye className="h-4 w-4" />{" "}
                            {row.isReviewed ? "Reviewed" : "Review students"}
                          </button>
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td
                        colSpan={5}
                        className="p-6 text-center text-slate-500"
                      >
                        No active saved setups match this semester, academic
                        year, and filters.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </TableScroll>
<Pagination label="Saved setup selection" pagination={bulkPagination} disabled={busy} />
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                className="btn-secondary"
                onClick={() => setPanel(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn-primary"
                disabled={
                  busy ||
                  !periodAvailable ||
                  !selectedRows.length ||
                  selectedRows.some((row) => row.issue || !row.isReviewed)
                }
                onClick={() => void createBulk()}
              >
                {busy
                  ? "Creating..."
                  : `Create ${selectedRows.length} assignment(s)`}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}

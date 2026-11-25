"use client";

import * as React from "react";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  where,
} from "firebase/firestore";
import { db, firebaseReady } from "@/lib/firebase/client";
import { useAuth } from "@/lib/firebase/auth-context";
import { DataTable, PageHeader } from "@/components/data-table";
import type { Teacher, Evaluation, Department } from "@/lib/types";
import { CircleAlert, RefreshCw, Star } from "lucide-react";
import { loadReleasedDepartmentResults } from "@/lib/firebase/department-results";

export default function DeptTeachersPage() {
  const { profile } = useAuth();
  const [dept, setDept] = React.useState<Department | null>(null);
  const [teachers, setTeachers] = React.useState<
    Array<{ teacher: Teacher; score: number; count: number }>
  >([]);
  const [loading, setLoading] = React.useState(true);
  const [noDept, setNoDept] = React.useState(false);
  const [error, setError] = React.useState("");
  const [releasedPeriods, setReleasedPeriods] = React.useState(0);

  const load = React.useCallback(async () => {
    if (!profile || !firebaseReady) return;
    if (profile.role !== "department_head" && profile.role !== "admin") return;
    setLoading(true);
    setError("");
    setNoDept(false);
    try {
      const deptId = profile.departmentId;
      if (!deptId) {
        setNoDept(true);
        setDept(null);
        setTeachers([]);
        return;
      }

      const [departmentSnapshot, teacherSnapshot, results] = await Promise.all([
        getDoc(doc(db, "departments", deptId)),
        getDocs(
          query(
            collection(db, "teachers"),
            where("departmentId", "==", deptId),
          ),
        ),
        loadReleasedDepartmentResults(deptId),
      ]);
      if (!departmentSnapshot.exists()) {
        throw new Error("Your assigned department record was not found.");
      }
      setDept({
        id: departmentSnapshot.id,
        ...(departmentSnapshot.data() as Omit<Department, "id">),
      });
      setReleasedPeriods(results.periods.length);
      const teacherList = teacherSnapshot.docs.map((item) => ({
        id: item.id,
        ...(item.data() as Omit<Teacher, "id">),
      }));
      const grouped: Record<string, { total: number; count: number }> = {};
      for (const evaluation of results.evaluations as Evaluation[]) {
        if (!grouped[evaluation.teacherId]) {
          grouped[evaluation.teacherId] = { total: 0, count: 0 };
        }
        grouped[evaluation.teacherId].total += evaluation.averageScore;
        grouped[evaluation.teacherId].count += 1;
      }
      setTeachers(
        teacherList
          .map((teacher) => ({
            teacher,
            score: grouped[teacher.id]
              ? +(
                  grouped[teacher.id].total / grouped[teacher.id].count
                ).toFixed(2)
              : 0,
            count: grouped[teacher.id]?.count ?? 0,
          }))
          .sort((a, b) => b.score - a.score),
      );
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : "Department teachers could not be loaded.",
      );
      setTeachers([]);
    } finally {
      setLoading(false);
    }
  }, [profile]);

  React.useEffect(() => {
    void load();
  }, [load]);

  return (
    <div>
      <PageHeader
        title="My Teachers"
        description={
          dept ? `Teachers in ${dept.name}` : "Department performance overview."
        }
      />

      {error ? (
        <div className="flex flex-col gap-3 border-l-4 border-rose-500 bg-rose-50 p-4 text-rose-800 dark:bg-rose-500/10 dark:text-rose-200 sm:flex-row sm:items-center">
          <CircleAlert className="h-5 w-5 shrink-0" />
          <p className="min-w-0 flex-1 text-sm">{error}</p>
          <button
            type="button"
            onClick={load}
            className="btn-secondary shrink-0"
          >
            <RefreshCw className="h-4 w-4" /> Retry
          </button>
        </div>
      ) : noDept ? (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-700">
          You are not assigned to a department. Ask an administrator to set your
          department.
        </div>
      ) : loading ? (
        <div className="flex h-40 items-center justify-center">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-brand-200 border-t-brand-600" />
        </div>
      ) : (
        <div className="space-y-4">
          {releasedPeriods === 0 && (
            <div className="border-l-4 border-brand-500 bg-brand-50 p-4 text-sm text-brand-800 dark:bg-brand-500/10 dark:text-brand-200">
              Teacher ratings become available after an evaluation period
              closes.
            </div>
          )}
          <DataTable
            label="Teacher performance"
            rows={teachers.map((row, index) => ({
              ...row,
              id: row.teacher.id,
              rank: index + 1,
              name: row.teacher.displayName,
              email: row.teacher.email ?? "",
            }))}
            getId={(row) => row.id}
            searchKeys={["name", "email"]}
            empty="No teachers found"
            columns={[
              { key: "rank", label: "#", className: "w-16" },
              {
                key: "name",
                label: "Teacher",
                className: "min-w-[14rem]",
                render: (row) => (
                  <div>
                    <p className="font-semibold">{row.name}</p>
                    <p className="text-xs text-slate-500">{row.email}</p>
                  </div>
                ),
              },
              {
                key: "score",
                label: "Released average",
                render: (row) => (
                  <span className="inline-flex items-center gap-1 font-semibold text-amber-600">
                    <Star className="h-4 w-4 shrink-0" />
                    {row.score > 0
                      ? row.score.toFixed(2) + " / 5"
                      : "Not released"}
                  </span>
                ),
              },
              { key: "count", label: "Released evaluations" },
            ]}
          />
        </div>
      )}
    </div>
  );
}

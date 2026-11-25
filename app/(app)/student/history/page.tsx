"use client";

import * as React from "react";
import { CheckCircle2 } from "lucide-react";
import {
  collection,
  getDocs,
  onSnapshot,
  query,
  where,
} from "firebase/firestore";
import { db, firebaseReady } from "@/lib/firebase/client";
import { useAuth } from "@/lib/firebase/auth-context";
import { DataTable, PageHeader } from "@/components/data-table";
import type {
  EvaluationCompletion,
  EvaluationPeriod,
  Subject,
  Teacher,
} from "@/lib/types";
import { fmtDateTime } from "@/lib/utils-extras";

export default function StudentHistoryPage() {
  const { user } = useAuth();
  const [completions, setCompletions] = React.useState<EvaluationCompletion[]>(
    [],
  );
  const [teachers, setTeachers] = React.useState<Record<string, string>>({});
  const [subjects, setSubjects] = React.useState<Record<string, string>>({});
  const [periods, setPeriods] = React.useState<Record<string, string>>({});

  React.useEffect(() => {
    if (!user || !firebaseReady) return;
    const completionQuery = query(
      collection(db, "evaluationCompletions"),
      where("studentId", "==", user.uid),
    );
    const unsubscribe = onSnapshot(completionQuery, (snapshot) => {
      setCompletions(
        snapshot.docs
          .map((item) => ({
            id: item.id,
            ...(item.data() as Omit<EvaluationCompletion, "id">),
          }))
          .sort((a, b) => b.submittedAt - a.submittedAt),
      );
    });

    void (async () => {
      const [teacherSnapshot, subjectSnapshot, periodSnapshot] =
        await Promise.all([
          getDocs(collection(db, "teachers")),
          getDocs(collection(db, "subjects")),
          getDocs(collection(db, "evaluationPeriods")),
        ]);
      setTeachers(
        Object.fromEntries(
          teacherSnapshot.docs.map((item) => [
            item.id,
            (item.data() as Teacher).displayName,
          ]),
        ),
      );
      setSubjects(
        Object.fromEntries(
          subjectSnapshot.docs.map((item) => [
            item.id,
            (item.data() as Subject).name,
          ]),
        ),
      );
      setPeriods(
        Object.fromEntries(
          periodSnapshot.docs.map((item) => [
            item.id,
            (item.data() as EvaluationPeriod).name,
          ]),
        ),
      );
    })();
    return () => unsubscribe();
  }, [user]);

  return (
    <div>
      <PageHeader
        title="My Evaluation History"
        description="Submission receipts are shown here. Your ratings and comments remain separate and anonymous."
      />

      <DataTable
        label="Evaluation history"
        rows={completions.map((completion) => ({
          ...completion,
          teacherName: teachers[completion.teacherId] ?? "Teacher",
          subjectName: subjects[completion.subjectId] ?? "Subject",
          periodName: periods[completion.periodId] ?? "Period",
        }))}
        searchKeys={["teacherName", "subjectName", "periodName"]}
        empty="No evaluations submitted yet"
        columns={[
          { key: "teacherName", label: "Teacher" },
          { key: "subjectName", label: "Subject", className: "min-w-[14rem]" },
          { key: "periodName", label: "Period" },
          {
            key: "submittedAt",
            label: "Submitted",
            render: (row) => fmtDateTime(row.submittedAt),
          },
          {
            key: "status",
            label: "Status",
            render: () => (
              <span className="inline-flex items-center gap-1 text-emerald-600">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                Completed
              </span>
            ),
          },
        ]}
      />
    </div>
  );
}

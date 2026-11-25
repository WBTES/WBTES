import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { adminDb } from "@/lib/firebase/admin";
import { apiErrorResponse, asString } from "@/lib/server/api-response";
import { ApiError, requireAdmin } from "@/lib/server/require-admin";
import { writeAuditLog } from "@/lib/server/audit";
import {
  readSetup,
  validateSetupReferences,
} from "@/lib/server/assignment-setups";
import {
  assignmentOverlapsSetup,
  sameStudentRoster,
  setupMatchesPeriod,
  studentMatchesSetup,
} from "@/lib/teaching-assignments";
import { effectivePeriodStatus } from "@/lib/periods";
import type {
  AppUser,
  EvaluationPeriod,
  TeacherAssignment,
  TeacherAssignmentSetup,
} from "@/lib/types";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const admin = await requireAdmin(request);
    const body = (await request.json()) as {
      periodId?: unknown;
      setups?: Array<{
        id?: unknown;
        studentIds?: unknown;
        updatedAt?: unknown;
      }>;
    };
    const periodId = asString(body.periodId, "Evaluation period", 200);
    if (
      !Array.isArray(body.setups) ||
      body.setups.length < 1 ||
      body.setups.length > 100
    ) {
      throw new ApiError(400, "Select between 1 and 100 saved setups.");
    }
    const selections = body.setups.map((selection) => {
      if (
        !selection ||
        !Array.isArray(selection.studentIds) ||
        selection.studentIds.some(
          (id) => typeof id !== "string" || !id || id.length > 200,
        )
      ) {
        throw new ApiError(
          400,
          "Review the matching students for every selected setup.",
        );
      }
      if (typeof selection.updatedAt !== "number")
        throw new ApiError(400, "Refresh and review the saved setups.");
      return {
        id: asString(selection.id, "Setup", 200),
        studentIds: selection.studentIds as string[],
        updatedAt: selection.updatedAt,
      };
    });
    if (
      new Set(selections.map((selection) => selection.id)).size !==
      selections.length
    )
      throw new ApiError(400, "Select each setup only once.");

    const result = await adminDb.runTransaction(async (transaction) => {
      const periodDoc = await transaction.get(
        adminDb.collection("evaluationPeriods").doc(periodId),
      );
      if (!periodDoc.exists)
        throw new ApiError(404, "Evaluation period was not found.");
      const period = { ...periodDoc.data(), id: periodId } as EvaluationPeriod;
      if (effectivePeriodStatus(period) === "closed")
        throw new ApiError(
          409,
          "Closed or expired evaluation periods cannot receive new assignments.",
        );
      const students = await transaction.get(
        adminDb.collection("users").where("role", "==", "student"),
      );
      const roster = students.docs.map((doc) => ({
        ...doc.data(),
        uid: doc.id,
      })) as AppUser[];
      const assignments = await transaction.get(
        adminDb
          .collection("teacherAssignments")
          .where("periodId", "==", periodId),
      );
      const existing = assignments.docs.map((doc) => ({
        ...doc.data(),
        id: doc.id,
      })) as TeacherAssignment[];
      const plans: Array<{
        ref: FirebaseFirestore.DocumentReference;
        data: Omit<TeacherAssignment, "id">;
      }> = [];
      let alreadyCreated = 0;
      for (const selection of selections) {
        const source = await transaction.get(
          adminDb.collection("teacherAssignmentSetups").doc(selection.id),
        );
        if (!source.exists)
          throw new ApiError(
            409,
            "A selected setup was deleted. Refresh the saved setups.",
          );
        const setup = {
          ...source.data(),
          id: source.id,
        } as TeacherAssignmentSetup;
        if (selection.updatedAt !== setup.updatedAt)
          throw new ApiError(
            409,
            "A selected setup changed. Refresh the saved setups and review it again.",
          );
        if (!setup.active || !setupMatchesPeriod(setup, period))
          throw new ApiError(
            409,
            "A selected setup does not match this semester and academic year.",
          );
        const valid = await validateSetupReferences(
          transaction,
          readSetup(setup as unknown as Record<string, unknown>),
        );
        if (valid.departmentId !== setup.departmentId)
          throw new ApiError(
            409,
            "The setup department changed. Review the setup before assigning students.",
          );
        const assignmentId = `setup_${createHash("sha256")
          .update(JSON.stringify([periodId, setup.id]))
          .digest("hex")}`;
        if (existing.some((assignment) => assignment.id === assignmentId)) {
          alreadyCreated++;
          continue;
        }
        const studentIds = roster
          .filter((student) => studentMatchesSetup(student, setup))
          .map((student) => student.uid);
        if (!sameStudentRoster(selection.studentIds, studentIds)) {
          throw new ApiError(
            409,
            "The matching student list changed. Review the current roster before creating assignments.",
          );
        }
        if (
          existing.some((assignment) =>
            assignmentOverlapsSetup(assignment, setup),
          )
        ) {
          throw new ApiError(
            409,
            "This teacher, subject, and class already have an assignment in this period.",
          );
        }
        const data = {
          teacherId: setup.teacherId,
          subjectId: setup.subjectId,
          departmentId: setup.departmentId,
          setupId: setup.id,
          periodId,
          programIds: [setup.programId],
          yearLevels: [setup.yearLevel],
          sections: [setup.section],
          studentIds,
          targetStudentCount: Math.max(
            setup.expectedStudents,
            studentIds.length,
          ),
          createdAt: Date.now(),
        };
        plans.push({
          ref: adminDb.collection("teacherAssignments").doc(assignmentId),
          data,
        });
      }
      // All validation and reads finish before any assignment is written.
      for (const plan of plans) transaction.create(plan.ref, plan.data);
      return {
        created: plans.length,
        alreadyCreated,
        periodStatus: effectivePeriodStatus(period),
      };
    });
    await writeAuditLog({
      userId: admin.uid,
      userEmail: admin.email,
      userRole: "admin",
      action: "teacher_assignments_bulk_created",
      metadata: { periodId, ...result },
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return apiErrorResponse(error, "Bulk assignments could not be created.");
  }
}

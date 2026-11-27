import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { adminDb } from "@/lib/firebase/admin";
import { apiErrorResponse } from "@/lib/server/api-response";
import { ApiError, requireAdmin } from "@/lib/server/require-admin";
import { writeAuditLog } from "@/lib/server/audit";
import { readSetup, setupKey } from "@/lib/server/assignment-setups";
import { setupIssue } from "@/lib/teaching-assignments";
import type {
  Program,
  Subject,
  Teacher,
  TeacherAssignmentSetup,
} from "@/lib/types";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const admin = await requireAdmin(request);
    const body = await request.json();
    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body) ||
      !body.teacher ||
      typeof body.teacher !== "object" ||
      Array.isArray(body.teacher) ||
      !body.setup ||
      typeof body.setup !== "object" ||
      Array.isArray(body.setup)
    ) {
      throw new ApiError(
        400,
        "Enter a teacher and an initial assignment setup.",
      );
    }
    if (
      typeof body.creationId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        body.creationId,
      )
    ) {
      throw new ApiError(400, "Reopen Add teacher before saving.");
    }
    const id = body.creationId.toLowerCase();
    const raw = body.teacher as Record<string, unknown>;
    const text = (key: string, maximum: number, optional = false) => {
      const value = raw[key];
      if (optional && (value === undefined || value === "")) return "";
      if (
        typeof value !== "string" ||
        (!optional && !value.trim()) ||
        value.trim().length > maximum ||
        /[\x00-\x1f\x7f]/.test(value)
      ) {
        throw new ApiError(400, `Enter a valid ${key}.`);
      }
      return value.trim();
    };
    const list = (key: string, maximum: number, optional = false) => {
      const value = raw[key];
      if (
        !Array.isArray(value) ||
        value.length > maximum ||
        (!optional && !value.length) ||
        value.some(
          (item) =>
            typeof item !== "string" ||
            !item.trim() ||
            item.trim().length > 200 ||
            /[\x00-\x1f\x7f]/.test(item) ||
            (key !== "sections" && item.includes("/")),
        )
      ) {
        throw new ApiError(400, `Select valid ${key}.`);
      }
      const values = value.map((item: string) => item.trim());
      if (
        new Set(values.map((item) => key === "sections" ? item.toLowerCase() : item)).size !== values.length
      ) {
        throw new ApiError(400, `Select each ${key} value only once.`);
      }
      return values.sort();
    };
    if (typeof raw.expectedStudents !== "number")
      throw new ApiError(400, "Enter a valid expected student count.");
    const teacher = {
      displayName: text("displayName", 200),
      email: text("email", 254, true),
      employeeId: text("employeeId", 100, true),
      departmentId: text("departmentId", 200),
      subjectIds: list("subjectIds", 100),
      programIds: list("programIds", 100),
      yearLevels: list("yearLevels", 4),
      sections: list("sections", 100, true),
      status:
        raw.status === "inactive" ? ("inactive" as const) : ("active" as const),
      expectedStudents: raw.expectedStudents,
    };
    if (raw.status !== "active" && raw.status !== "inactive")
      throw new ApiError(400, "Select a valid teacher status.");
    if (teacher.departmentId.includes("/"))
      throw new ApiError(400, "Select a valid department.");
    if (teacher.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(teacher.email))
      throw new ApiError(400, "Enter a valid email address.");
    if (
      teacher.yearLevels.some(
        (year) => !["1st", "2nd", "3rd", "4th"].includes(year),
      )
    )
      throw new ApiError(400, "Select valid year levels.");
    const setup = readSetup({
      ...body.setup,
      teacherId: id,
      expectedStudents: raw.expectedStudents,
      active: teacher.status === "active",
    });
    teacher.expectedStudents = setup.expectedStudents;
    const setupId = setupKey(setup);
    const fingerprint = createHash("sha256")
      .update(JSON.stringify({ teacher, setup }))
      .digest("hex");
    const teacherRef = adminDb.collection("teachers").doc(id);
    const setupRef = adminDb.collection("teacherAssignmentSetups").doc(setupId);
    const created = await adminDb.runTransaction(async (transaction) => {
      const [existingTeacher, existingSetup] = await transaction.getAll(
        teacherRef,
        setupRef,
      );
      if (existingTeacher.exists) {
        if (
          existingTeacher.data()?.creationRequestHash === fingerprint &&
          existingSetup.exists
        )
          return false;
        throw new ApiError(
          409,
          "This teacher creation was already saved. Refresh the Teachers page before making changes.",
        );
      }
      if (existingSetup.exists)
        throw new ApiError(
          409,
          "An assignment setup already uses this teacher ID.",
        );
      const references = await transaction.getAll(
        adminDb.collection("departments").doc(teacher.departmentId),
        ...teacher.subjectIds.map((subjectId) =>
          adminDb.collection("subjects").doc(subjectId),
        ),
        ...teacher.programIds.map((programId) =>
          adminDb.collection("programs").doc(programId),
        ),
      );
      if (!references[0].exists)
        throw new ApiError(400, "The selected department no longer exists.");
      const subjects = references.slice(1, 1 + teacher.subjectIds.length);
      const programs = references.slice(1 + teacher.subjectIds.length);
      if (
        subjects.some(
          (item) =>
            !item.exists || item.data()?.departmentId !== teacher.departmentId,
        )
      ) {
        throw new ApiError(
          400,
          "Every selected subject must belong to the teacher's department.",
        );
      }
      if (
        programs.some(
          (item) =>
            !item.exists ||
            item.data()?.departmentId !== teacher.departmentId ||
            item.data()?.status !== "active",
        )
      ) {
        throw new ApiError(
          400,
          "Every selected program must be active and belong to the teacher's department.",
        );
      }
      const subject = subjects.find((item) => item.id === setup.subjectId);
      const program = programs.find((item) => item.id === setup.programId);
      const issue = setupIssue(
        {
          ...setup,
          departmentId: teacher.departmentId,
          active: true,
        } as TeacherAssignmentSetup,
        { ...teacher, id, createdAt: 0, status: "active" } as Teacher,
        subject
          ? ({ ...subject.data(), id: subject.id } as Subject)
          : undefined,
        program
          ? ({ ...program.data(), id: program.id } as Program)
          : undefined,
      );
      if (issue) throw new ApiError(400, issue);
      const now = Date.now();
      transaction.create(teacherRef, {
        ...teacher,
        createdAt: now,
        updatedAt: now,
        photoURL: null,
        creationRequestHash: fingerprint,
      });
      transaction.create(setupRef, {
        ...setup,
        departmentId: teacher.departmentId,
        createdAt: now,
        updatedAt: now,
      });
      return true;
    });
    if (created)
      await writeAuditLog({
        userId: admin.uid,
        userEmail: admin.email,
        userRole: "admin",
        action: "teacher_created",
        metadata: {
          teacherId: id,
          setupId,
          expectedStudents: setup.expectedStudents,
        },
      });
    return NextResponse.json(
      { ok: true, id, setupId, created },
      { status: created ? 201 : 200 },
    );
  } catch (error) {
    return apiErrorResponse(
      error,
      "Teacher and assignment setup could not be saved.",
    );
  }
}

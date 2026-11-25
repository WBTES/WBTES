import "server-only";
import { createHash } from "node:crypto";
import { adminDb } from "@/lib/firebase/admin";
import { ApiError } from "@/lib/server/require-admin";
import { setupIssue } from "@/lib/teaching-assignments";
import type {
  Program,
  Subject,
  Teacher,
  TeacherAssignmentSetup,
} from "@/lib/types";

export function readSetup(input: Record<string, unknown>) {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new ApiError(400, "Enter a valid assignment setup.");
  const text = (key: string, maximum = 200) => {
    const value = input[key];
    if (
      typeof value !== "string" ||
      !value.trim() ||
      value.trim().length > maximum ||
      /[\x00-\x1f\x7f]/.test(value)
    ) {
      throw new ApiError(400, `Enter a valid ${key}.`);
    }
    return value.trim();
  };
  const semester = text("semester");
  const academicYear = text("academicYear");
  const yearLevel = text("yearLevel");
  const expectedStudents = Number(input.expectedStudents);
  if (!["1st", "2nd", "summer"].includes(semester))
    throw new ApiError(400, "Select a valid semester.");
  if (
    !/^\d{4}-\d{4}$/.test(academicYear) ||
    Number(academicYear.slice(5)) !== Number(academicYear.slice(0, 4)) + 1
  ) {
    throw new ApiError(400, "Enter an academic year such as 2026-2027.");
  }
  if (!["1st", "2nd", "3rd", "4th"].includes(yearLevel))
    throw new ApiError(400, "Select a valid year level.");
  if (
    input.expectedStudents === "" ||
    input.expectedStudents === null ||
    !Number.isSafeInteger(expectedStudents) ||
    expectedStudents < 1 ||
    expectedStudents > 10000
  ) {
    throw new ApiError(
      400,
      "Expected students must be a whole number between 1 and 10000.",
    );
  }
  if (input.active !== undefined && typeof input.active !== "boolean")
    throw new ApiError(400, "Invalid setup status.");
  return {
    teacherId: text("teacherId"),
    subjectId: text("subjectId"),
    programId: text("programId"),
    semester: semester as TeacherAssignmentSetup["semester"],
    academicYear,
    yearLevel,
    section: text("section", 100),
    expectedStudents,
    active: input.active !== false,
  };
}

export function setupKey(setup: ReturnType<typeof readSetup>) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        setup.teacherId,
        setup.subjectId,
        setup.semester,
        setup.academicYear,
        setup.programId,
        setup.yearLevel,
        setup.section.toLowerCase(),
      ]),
    )
    .digest("hex");
}

export async function validateSetupReferences(
  transaction: FirebaseFirestore.Transaction,
  input: ReturnType<typeof readSetup>,
) {
  const [teacherDoc, subjectDoc, programDoc] = await transaction.getAll(
    adminDb.collection("teachers").doc(input.teacherId),
    adminDb.collection("subjects").doc(input.subjectId),
    adminDb.collection("programs").doc(input.programId),
  );
  const teacher = teacherDoc.exists
    ? ({ ...teacherDoc.data(), id: teacherDoc.id } as Teacher)
    : undefined;
  const subject = subjectDoc.exists
    ? ({ ...subjectDoc.data(), id: subjectDoc.id } as Subject)
    : undefined;
  const program = programDoc.exists
    ? ({ ...programDoc.data(), id: programDoc.id } as Program)
    : undefined;
  const setup = {
    ...input,
    departmentId: teacher?.departmentId ?? "",
    active: true,
  } as TeacherAssignmentSetup;
  const issue = setupIssue(setup, teacher, subject, program);
  if (issue) throw new ApiError(400, issue);
  return { ...input, departmentId: teacher!.departmentId };
}

import type {
  AppUser,
  EvaluationPeriod,
  Program,
  Subject,
  Teacher,
  TeacherAssignment,
  TeacherAssignmentSetup,
} from "@/lib/types";

export function setupMatchesPeriod(
  setup: TeacherAssignmentSetup,
  period: EvaluationPeriod,
) {
  return (
    ["1st", "2nd", "summer"].includes(setup.semester) &&
    typeof setup.academicYear === "string" &&
    /^\d{4}-\d{4}$/.test(setup.academicYear) &&
    Number(setup.academicYear.slice(5)) === Number(setup.academicYear.slice(0, 4)) + 1 &&
    setup.semester === period.semester &&
    setup.academicYear === period.academicYear
  );
}

export function setupIssue(
  setup: TeacherAssignmentSetup,
  teacher?: Teacher,
  subject?: Subject,
  program?: Program,
) {
  if (!setup.active) return "Setup is inactive";
  if (!teacher || teacher.status === "inactive")
    return "Teacher is unavailable";
  if (!subject || !teacher.subjectIds?.includes(setup.subjectId))
    return "Subject is not assigned to this teacher";
  if (!program || program.status !== "active")
    return "Program is inactive or unavailable";
  if (
    subject.departmentId !== teacher.departmentId ||
    program.departmentId !== teacher.departmentId ||
    setup.departmentId !== teacher.departmentId
  )
    return "Teacher, subject, and program must share a department";
  if (
    teacher.programIds?.length &&
    !teacher.programIds.includes(setup.programId)
  )
    return "Program is outside the teacher's scope";
  if (
    teacher.yearLevels?.length &&
    !teacher.yearLevels.includes(setup.yearLevel)
  )
    return "Year is outside the teacher's scope";
  if (
    teacher.sections?.length &&
    !teacher.sections.some(
      (section) =>
        section.trim().toLowerCase() === setup.section.trim().toLowerCase(),
    )
  ) {
    return "Section is outside the teacher's scope";
  }
  return "";
}

export function studentMatchesSetup(
  student: AppUser,
  setup: TeacherAssignmentSetup,
) {
  return (
    student.role === "student" &&
    (student.status ?? "active") === "active" &&
    student.departmentId === setup.departmentId &&
    student.programId === setup.programId &&
    student.yearLevel === setup.yearLevel &&
    student.section?.trim().toLowerCase() === setup.section.trim().toLowerCase()
  );
}

export function sameStudentRoster(a: string[], b: string[]) {
  const unique = new Set(a);
  return (
    unique.size === a.length &&
    unique.size === b.length &&
    b.every((id) => unique.has(id))
  );
}

export function assignmentOverlapsSetup(
  assignment: TeacherAssignment,
  setup: TeacherAssignmentSetup,
) {
  return (
    assignment.teacherId === setup.teacherId &&
    assignment.subjectId === setup.subjectId &&
    (!assignment.programIds?.length ||
      assignment.programIds.includes(setup.programId)) &&
    (!assignment.yearLevels?.length ||
      assignment.yearLevels.includes(setup.yearLevel)) &&
    (!assignment.sections?.length ||
      assignment.sections.some(
        (section) =>
          section.trim().toLowerCase() === setup.section.trim().toLowerCase(),
      ))
  );
}

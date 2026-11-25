import { NextResponse } from "next/server";
import { adminDb } from "@/lib/firebase/admin";
import { apiErrorResponse, asString } from "@/lib/server/api-response";
import { ApiError, requireAdmin } from "@/lib/server/require-admin";
import {
  readSetup,
  setupKey,
  validateSetupReferences,
} from "@/lib/server/assignment-setups";
import { writeAuditLog } from "@/lib/server/audit";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    await requireAdmin(request);
    const params = new URL(request.url).searchParams;
    let query: FirebaseFirestore.Query = adminDb.collection(
      "teacherAssignmentSetups",
    );
    for (const field of ["teacherId", "subjectId"] as const) {
      if (params.has(field)) {
        query = query
          .where(field, "==", asString(params.get(field), field, 200))
          .limit(1);
        break;
      }
    }
    const snapshot = await query.get();
    return NextResponse.json(
      { setups: snapshot.docs.map((doc) => ({ ...doc.data(), id: doc.id })) },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return apiErrorResponse(error, "Assignment setups could not be loaded.");
  }
}

export async function POST(request: Request) {
  return save(request, false);
}
export async function PATCH(request: Request) {
  return save(request, true);
}

async function save(request: Request, editing: boolean) {
  try {
    const admin = await requireAdmin(request);
    const body = await request.json();
    const input = readSetup(body);
    const id = editing ? asString(body.id, "Setup", 200) : setupKey(input);
    const savedId = setupKey(input);
    const reference = adminDb.collection("teacherAssignmentSetups").doc(id);
    await adminDb.runTransaction(async (transaction) => {
      const existing = await transaction.get(reference);
      if (editing && !existing.exists)
        throw new ApiError(404, "Setup was not found.");
      if (!editing && existing.exists)
        throw new ApiError(
          409,
          "This teacher, subject, semester, and class already have a saved setup.",
        );
      if (editing && savedId !== id) {
        const replacement = await transaction.get(
          adminDb.collection("teacherAssignmentSetups").doc(savedId),
        );
        if (replacement.exists)
          throw new ApiError(
            409,
            "Another saved setup already uses this teacher, subject, semester, and class.",
          );
        const linked = await transaction.get(
          adminDb
            .collection("teacherAssignments")
            .where("setupId", "==", id)
            .limit(1),
        );
        if (!linked.empty)
          throw new ApiError(
            409,
            "This setup has already been used. Create a new setup to change its class or semester; existing assignments keep their reviewed scope.",
          );
      }
      const data = await validateSetupReferences(transaction, input);
      if (savedId !== id) transaction.delete(reference);
      transaction.set(
        adminDb.collection("teacherAssignmentSetups").doc(savedId),
        {
          ...data,
          createdAt: existing.data()?.createdAt ?? Date.now(),
          updatedAt: Date.now(),
        },
      );
    });
    await writeAuditLog({
      userId: admin.uid,
      userEmail: admin.email,
      userRole: "admin",
      action: editing ? "assignment_setup_updated" : "assignment_setup_created",
      metadata: { setupId: id },
    });
    return NextResponse.json(
      { ok: true, id: savedId },
      { status: editing ? 200 : 201 },
    );
  } catch (error) {
    return apiErrorResponse(error, "Assignment setup could not be saved.");
  }
}

export async function DELETE(request: Request) {
  try {
    const admin = await requireAdmin(request);
    const id = asString(
      new URL(request.url).searchParams.get("id"),
      "Setup",
      200,
    );
    const reference = adminDb.collection("teacherAssignmentSetups").doc(id);
    await adminDb.runTransaction(async (transaction) => {
      if (!(await transaction.get(reference)).exists)
        throw new ApiError(404, "Setup was not found.");
      transaction.delete(reference);
    });
    await writeAuditLog({
      userId: admin.uid,
      userEmail: admin.email,
      userRole: "admin",
      action: "assignment_setup_deleted",
      metadata: { setupId: id },
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return apiErrorResponse(error, "Setup could not be deleted.");
  }
}

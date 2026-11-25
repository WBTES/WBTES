import { authenticatedFetch, readApiResponse } from "@/lib/authenticated-fetch";

export async function assertNoSavedAssignmentSetups(
  field: "teacherId" | "subjectId",
  id: string,
) {
  const response = await authenticatedFetch(
    `/api/admin/assignment-setups?${field}=${encodeURIComponent(id)}`,
  );
  const result = await readApiResponse<{ setups: Array<{ id: string }> }>(
    response,
  );
  if (result.setups.length) {
    throw new Error(
      "Remove this record's saved teacher assignment setups before deleting it. Existing evaluations must be preserved.",
    );
  }
}

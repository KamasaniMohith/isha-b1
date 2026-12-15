"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { FormState } from "@/components/form-feedback";
import { requireSession } from "@/modules/auth/session";
import { getWorkspace } from "./queries";
import { canManageTeam, createWorkspaceSchema, identifier, membershipSchema } from "./validation";

export async function createWorkspace(_previous: FormState, formData: FormData): Promise<FormState> {
  const { supabase } = await requireSession();
  const name = String(formData.get("name") ?? "").trim();
  const input = createWorkspaceSchema.safeParse({ name, requestId: formData.get("requestId") });
  if (!input.success) return { error: input.error.issues[0].message, value: name };

  const { data, error } = await supabase.rpc("create_workspace", {
    p_name: input.data.name,
    p_request_id: input.data.requestId,
  });
  if (error || !data) {
    return { error: "Unable to create the workspace. Retry or reload the form.", value: name };
  }

  revalidatePath("/workspaces");
  redirect(`/workspaces/${data}`);
}

export async function updateMember(
  agencyId: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const { membership, user } = await getWorkspace(agencyId);
  if (!canManageTeam(membership.role)) return { error: "You cannot manage this team." };

  const accountId = String(formData.get("accountId") ?? "").trim();
  if (!identifier.safeParse(accountId).success) return { error: "Enter a valid account ID.", value: accountId };
  if (user.id === accountId) {
    const error = membership.role === "owner"
      ? "The workspace owner's membership cannot be changed."
      : "Ask another authorized member to manage your access.";
    return { error, value: accountId };
  }

  const revoke = formData.get("intent") === "revoke";
  const requested = membershipSchema.safeParse({
    accountId,
    role: formData.get("role"),
    financeAccess: formData.get("financeAccess") === "on",
  });
  if (!revoke && !requested.success) return { error: "Select a valid workspace role.", value: accountId };

  const role = !revoke && requested.success ? requested.data.role : null;
  const financeAccess = !revoke && requested.success && requested.data.financeAccess;
  if (membership.role !== "owner" && (role === "admin" || financeAccess)) {
    return { error: "Only the owner can grant admin or finance access.", value: accountId };
  }

  const { supabase } = await requireSession();
  const { error } = await supabase.rpc("update_workspace_membership", {
    p_agency_id: agencyId,
    p_user_id: accountId,
    p_role: role,
    p_finance_access: financeAccess,
  });
  if (error) {
    const message = error.code === "42501"
      ? "You cannot make that membership change."
      : "Unable to update membership. Confirm the account ID and try again.";
    return { error: message, value: accountId };
  }

  revalidatePath(`/workspaces/${agencyId}/team`);
  return { message: revoke ? "Workspace access revoked." : "Membership saved." };
}

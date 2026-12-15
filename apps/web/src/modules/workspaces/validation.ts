import { z } from "zod";
import type { Role } from "../../lib/supabase/database";

export const identifier = z.uuid();
export const createWorkspaceSchema = z.object({
  name: z.string().trim().min(2, "Use at least 2 characters for the workspace name.").max(100),
  requestId: identifier,
});
export const membershipSchema = z.object({
  accountId: identifier,
  role: z.enum(["admin", "manager", "viewer"]),
  financeAccess: z.boolean(),
});

export function canManageTeam(role: Role) {
  return role === "owner" || role === "admin";
}

export function canChangeMember(actorRole: Role, targetRole: Role, targetFinance: boolean) {
  return targetRole !== "owner"
    && (actorRole === "owner" || (actorRole === "admin" && targetRole !== "admin" && !targetFinance));
}

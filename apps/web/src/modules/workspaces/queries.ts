import { notFound } from "next/navigation";
import { cache } from "react";
import { requireSession } from "@/modules/auth/session";
import { canManageTeam, identifier } from "./validation";

export const getWorkspaces = cache(async () => {
  const { supabase } = await requireSession();
  const { data, error } = await supabase.from("agencies").select("id, name, timezone").order("name").order("id");
  if (error) throw new Error("Unable to read workspaces.");
  return data;
});

export const getWorkspace = cache(async (agencyId: string) => {
  const { supabase, user } = await requireSession();
  if (!identifier.safeParse(agencyId).success) notFound();

  const membership = await supabase.from("memberships")
    .select("role, finance_access")
    .eq("agency_id", agencyId)
    .eq("user_id", user.id)
    .is("revoked_at", null)
    .maybeSingle();
  if (membership.error) throw new Error("Unable to verify workspace access.");
  if (!membership.data) notFound();

  const agency = await supabase.from("agencies")
    .select("id, name, timezone")
    .eq("id", agencyId)
    .maybeSingle();
  if (agency.error) throw new Error("Unable to read the workspace.");
  if (!agency.data) notFound();

  return { agency: agency.data, membership: membership.data, user };
});

export async function getTeam(agencyId: string) {
  const workspace = await getWorkspace(agencyId);
  if (!canManageTeam(workspace.membership.role)) notFound();

  const { supabase } = await requireSession();
  const { data, error } = await supabase.from("memberships")
    .select("user_id, role, finance_access")
    .eq("agency_id", agencyId)
    .is("revoked_at", null)
    .order("created_at")
    .order("user_id");
  if (error) throw new Error("Unable to read workspace members.");
  return { ...workspace, members: data };
}

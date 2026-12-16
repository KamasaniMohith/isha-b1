import "server-only";
import { notFound } from "next/navigation";
import { cache } from "react";
import { requireSession } from "@/modules/auth/session";
import { getWorkspace } from "@/modules/workspaces/queries";
import { identifier } from "@/modules/workspaces/validation";
import { canWriteOperations } from "./validation";
import { localDate, workspaceMetrics } from "./metrics";
import type { Campaign, Client, Creator } from "./model";

type QueryResult<T> = { data: T | null; error: { code: string } | null };

function checked<T>(result: QueryResult<T>): T | null {
  if (result.error) throw new Error("Unable to load agency operations.");
  return result.data;
}
function required<T>(result: QueryResult<T>): T {
  return checked(result) ?? notFound();
}

async function allRows<T>(page: (start: number, end: number) => PromiseLike<QueryResult<T[]>>) {
  const rows: T[] = [];
  const size = 250;
  for (let start = 0; ; start += size) {
    const batch = checked(await page(start, start + size - 1)) ?? [];
    rows.push(...batch);
    if (batch.length < size) return rows;
  }
}

export const getOperationsScope = cache(async (agencyId: string) => {
  const [workspace, { supabase }] = await Promise.all([getWorkspace(agencyId), requireSession()]);
  return { ...workspace, supabase, canWrite: canWriteOperations(workspace.membership.role), finance: workspace.membership.finance_access };
});

export async function listCampaigns(agencyId: string) {
  const { supabase } = await getOperationsScope(agencyId);
  return allRows((start, end) => supabase.from("campaigns").select("*").eq("agency_id", agencyId).order("name").order("id").range(start, end));
}
export async function listClients(agencyId: string) {
  const { supabase } = await getOperationsScope(agencyId);
  return allRows((start, end) => supabase.from("clients").select("*").eq("agency_id", agencyId).order("name").order("id").range(start, end));
}

export async function getClient(agencyId: string, id: string) {
  const { supabase } = await getOperationsScope(agencyId);
  if (!identifier.safeParse(id).success) notFound();
  const [client, campaigns] = await Promise.all([
    supabase.from("clients").select("*").eq("agency_id", agencyId).eq("id", id).maybeSingle(),
    allRows((start, end) => supabase.from("campaigns").select("id, name, status").eq("agency_id", agencyId).eq("client_id", id).order("name").order("id").range(start, end)),
  ]);
  return { client: required<Client>(client), campaigns };
}

export async function listCreators(agencyId: string) {
  const { supabase } = await getOperationsScope(agencyId);
  return Promise.all([
    allRows((start, end) => supabase.from("creators").select("*").eq("agency_id", agencyId).order("name").order("id").range(start, end)),
    allRows((start, end) => supabase.from("creator_handles").select("*").eq("agency_id", agencyId).order("platform_key").order("id").range(start, end)),
  ]);
}

export async function listAssignees(agencyId: string) {
  const { supabase } = await getOperationsScope(agencyId);
  return checked(await supabase.rpc("operational_assignees", { p_agency_id: agencyId })) ?? [];
}
export type Assignees = Awaited<ReturnType<typeof listAssignees>>;

export async function getCreator(agencyId: string, id: string) {
  const { supabase, finance } = await getOperationsScope(agencyId);
  if (!identifier.safeParse(id).success) notFound();
  const creator = required<Creator>(await supabase.from("creators").select("*").eq("agency_id", agencyId).eq("id", id).maybeSingle());
  const [handles, activity, rate, assignments] = await Promise.all([
    allRows((start, end) => supabase.from("creator_handles").select("*").eq("agency_id", agencyId).eq("creator_id", id).order("platform_key").order("id").range(start, end)),
    supabase.from("operational_activity").select("*").eq("agency_id", agencyId).eq("entity_type", "creator").eq("entity_id", id).order("created_at", { ascending: false }).limit(50),
    finance ? supabase.from("creator_rates").select("*").eq("agency_id", agencyId).eq("creator_id", id).maybeSingle() : null,
    allRows((start, end) => supabase.from("campaign_creators").select("campaign_id, status").eq("agency_id", agencyId).eq("creator_id", id).order("id").range(start, end)),
  ]);
  return { creator, handles, activity: checked(activity) ?? [], rate: rate ? checked(rate) : null, assignments };
}

export async function getCampaign(agencyId: string, id: string) {
  const { supabase } = await getOperationsScope(agencyId);
  if (!identifier.safeParse(id).success) notFound();
  const campaign = required<Campaign>(await supabase.from("campaigns").select("*").eq("agency_id", agencyId).eq("id", id).maybeSingle());
  const [assignments, deliverables] = await Promise.all([
    allRows((start, end) => supabase.from("campaign_creators").select("*").eq("agency_id", agencyId).eq("campaign_id", id).order("id").range(start, end)),
    allRows((start, end) => supabase.from("deliverables").select("*").eq("agency_id", agencyId).eq("campaign_id", id).order("due_on").order("id").range(start, end)),
  ]);
  return { campaign, assignments, deliverables };
}

export async function getCampaignActivity(agencyId: string, campaignId: string) {
  const { supabase } = await getOperationsScope(agencyId);
  return checked(await supabase.from("operational_activity").select("*").eq("agency_id", agencyId).eq("campaign_id", campaignId)
    .order("created_at", { ascending: false }).order("id").limit(50)) ?? [];
}

export async function getDeliverableHistory(agencyId: string, campaignId: string) {
  const { supabase } = await getOperationsScope(agencyId);
  return allRows((start, end) => supabase.from("deliverable_history").select("*").eq("agency_id", agencyId).eq("campaign_id", campaignId)
    .order("expected_version").order("id").range(start, end));
}

export async function getBudget(agencyId: string, campaignId: string) {
  const { supabase, finance } = await getOperationsScope(agencyId);
  if (!finance) return null;
  return checked(await supabase.from("campaign_budgets").select("*").eq("agency_id", agencyId).eq("campaign_id", campaignId).maybeSingle());
}

export async function getTerms(agencyId: string, campaignId: string) {
  const { supabase, finance } = await getOperationsScope(agencyId);
  if (!finance) return [];
  return allRows((start, end) => supabase.from("assignment_terms").select("*").eq("agency_id", agencyId).eq("campaign_id", campaignId)
    .order("assignment_id").range(start, end));
}

export const getCampaignContext = cache(async (agencyId: string) => {
  const { supabase } = await getOperationsScope(agencyId);
  return allRows((start, end) => supabase.from("campaigns").select("id, name, status, ends_on, creator_target, deliverable_target")
    .eq("agency_id", agencyId).neq("status", "archived").order("name").order("id").range(start, end));
});

export async function getOperationsMetrics(agencyId: string) {
  const { supabase, agency } = await getOperationsScope(agencyId);
  const [campaigns, assignments, deliverables, creators, activity] = await Promise.all([
    getCampaignContext(agencyId),
    allRows((start, end) => supabase.from("campaign_creators").select("campaign_id, status").eq("agency_id", agencyId).order("id").range(start, end)),
    allRows((start, end) => supabase.from("deliverables").select("id, campaign_id, kind, status, due_on").eq("agency_id", agencyId).order("id").range(start, end)),
    supabase.from("creators").select("id", { count: "exact", head: true }).eq("agency_id", agencyId).neq("status", "archived"),
    supabase.from("operational_activity").select("action, created_at, entity_type, state, campaign_id, id").eq("agency_id", agencyId)
      .order("created_at", { ascending: false }).order("id").limit(10),
  ]);
  if (creators.error || creators.count === null) throw new Error("Unable to count active creator records.");
  return { metrics: workspaceMetrics(campaigns, assignments, deliverables, creators.count, localDate(new Date(), agency.timezone)),
    activity: checked(activity) ?? [], campaigns };
}

import { isRosterMember } from "./model";
import type { Assignment, Campaign, Deliverable } from "./model";

export function localDate(instant: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(instant);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return [values.year, values.month, values.day].join("-");
}

function datePlusDays(date: string, days: number) {
  const utc = new Date(date + "T00:00:00Z");
  utc.setUTCDate(utc.getUTCDate() + days);
  return utc.toISOString().slice(0, 10);
}

type CampaignInput = Pick<Campaign, "id" | "status" | "name" | "ends_on" | "creator_target" | "deliverable_target">;
type AssignmentInput = Pick<Assignment, "campaign_id" | "status">;
type DeliverableInput = Pick<Deliverable, "id" | "campaign_id" | "kind" | "due_on" | "status">;

export function isActiveCampaign(status: Campaign["status"]) {
  return status !== "archived" && status !== "completed" && status !== "draft";
}

export function campaignProgress(
  campaign: CampaignInput, assignments: readonly AssignmentInput[], deliverables: readonly DeliverableInput[], today: string,
) {
  const roster = assignments.filter((item) => isRosterMember(item.status));
  const confirmed = roster.filter((item) => ["confirmed", "active", "completed"].includes(item.status)).length;
  const work = deliverables.filter((item) => item.status !== "cancelled");
  const complete = work.filter((item) => item.status === "published").length;
  const open = work.filter((item) => item.status !== "published");
  const overdue = open.filter((item) => item.due_on < today);
  const soon = datePlusDays(today, 7);
  const upcoming = open.filter((item) => item.due_on >= today && item.due_on <= soon);
  const attention = [];
  if (isActiveCampaign(campaign.status)) {
    if (overdue.length) attention.push("Overdue deliverables");
    if (roster.length < Math.max(1, campaign.creator_target)) attention.push("Missing creator assignments");
    if (campaign.ends_on && campaign.ends_on < today) attention.push("Campaign end date passed");
    if (campaign.ends_on && campaign.ends_on >= today && campaign.ends_on <= soon
      && complete < Math.max(work.length, campaign.deliverable_target)) attention.push("Incomplete deliverables near campaign end");
  }
  return {
    roster: roster.length, confirmed, total: work.length, complete, overdue: overdue.length, attention,
    upcoming: upcoming.sort((a, b) => a.due_on.localeCompare(b.due_on) || a.id.localeCompare(b.id)),
  };
}

function groupByCampaign<Row extends { campaign_id: string }>(rows: readonly Row[]) {
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    const existing = groups.get(row.campaign_id);
    if (existing) existing.push(row);
    else groups.set(row.campaign_id, [row]);
  }
  return groups;
}

export function workspaceMetrics(campaigns: readonly CampaignInput[], assignments: readonly AssignmentInput[],
  deliverables: readonly DeliverableInput[], creators: number, today: string) {
  const roster = groupByCampaign(assignments);
  const work = groupByCampaign(deliverables);
  const progress = campaigns.filter((item) => item.status !== "archived").map((campaign) => ({
    id: campaign.id, name: campaign.name, status: campaign.status,
    ...campaignProgress(campaign, roster.get(campaign.id) ?? [], work.get(campaign.id) ?? [], today),
  }));
  const active = progress.filter((item) => isActiveCampaign(item.status));
  return {
    campaigns: progress.length, active: active.length, creators,
    complete: progress.reduce((total, item) => total + item.complete, 0),
    deliverables: progress.reduce((total, item) => total + item.total, 0),
    overdue: active.reduce((total, item) => total + item.overdue, 0),
    attention: active.filter((item) => item.attention.length),
    upcoming: active.flatMap((item) => item.upcoming.map((due) => ({ ...due, campaign: item.name })))
      .sort((a, b) => a.due_on.localeCompare(b.due_on) || a.id.localeCompare(b.id)),
    progress,
  };
}
export type WorkspaceMetrics = ReturnType<typeof workspaceMetrics>;

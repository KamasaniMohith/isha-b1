export type CampaignMetricCampaign = {
  id: string;
  status: string;
  name: string;
  ends_on: string | null;
  creator_target: number;
  deliverable_target: number;
};

export type CampaignMetricAssignment = {
  campaign_id: string;
  status: string;
};

export type CampaignMetricDeliverable = {
  id: string;
  campaign_id: string;
  kind: string;
  due_on: string;
  status: string;
};

export function isRosterMember(status: string) {
  return status !== "archived" && status !== "declined";
}

export function localDate(instant: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instant);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return [values.year, values.month, values.day].join("-");
}

function datePlusDays(date: string, days: number) {
  const utc = new Date(date + "T00:00:00Z");
  utc.setUTCDate(utc.getUTCDate() + days);
  return utc.toISOString().slice(0, 10);
}

export function isActiveCampaign(status: string) {
  return status !== "archived" && status !== "completed" && status !== "draft";
}

function calculateCampaignProgress(
  campaign: CampaignMetricCampaign,
  assignments: readonly CampaignMetricAssignment[],
  deliverables: readonly CampaignMetricDeliverable[],
  today: string,
) {
  const roster = assignments.filter((item) => isRosterMember(item.status));
  const confirmed = roster.filter((item) => ["confirmed", "active", "completed"].includes(item.status)).length;
  const work = deliverables.filter((item) => item.status !== "cancelled");
  const complete = work.filter((item) => item.status === "published").length;
  const open = work.filter((item) => item.status !== "published");
  const overdueItems = open
    .filter((item) => item.due_on < today)
    .sort((a, b) => a.due_on.localeCompare(b.due_on) || a.id.localeCompare(b.id));
  const soon = datePlusDays(today, 6);
  const upcoming = open.filter((item) => item.due_on >= today && item.due_on <= soon);
  const attention: string[] = [];
  if (isActiveCampaign(campaign.status)) {
    if (overdueItems.length) attention.push("Overdue deliverables");
    if (roster.length < Math.max(1, campaign.creator_target)) attention.push("Missing creator assignments");
    if (campaign.ends_on && campaign.ends_on < today) attention.push("Campaign end date passed");
    if (campaign.ends_on && campaign.ends_on >= today && campaign.ends_on <= soon
      && complete < Math.max(work.length, campaign.deliverable_target)) {
      attention.push("Incomplete deliverables near campaign end");
    }
  }
  const progress = {
    roster: roster.length,
    confirmed,
    total: work.length,
    complete,
    overdue: overdueItems.length,
    attention,
    upcoming: upcoming.sort((a, b) => a.due_on.localeCompare(b.due_on) || a.id.localeCompare(b.id)),
  };
  return { progress, overdueItems };
}

export function campaignProgressWithEvidence(
  campaign: CampaignMetricCampaign,
  assignments: readonly CampaignMetricAssignment[],
  deliverables: readonly CampaignMetricDeliverable[],
  today: string,
) {
  return calculateCampaignProgress(campaign, assignments, deliverables, today);
}

export function campaignProgress(
  campaign: CampaignMetricCampaign,
  assignments: readonly CampaignMetricAssignment[],
  deliverables: readonly CampaignMetricDeliverable[],
  today: string,
) {
  return calculateCampaignProgress(campaign, assignments, deliverables, today).progress;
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

export function workspaceMetrics(
  campaigns: readonly CampaignMetricCampaign[],
  assignments: readonly CampaignMetricAssignment[],
  deliverables: readonly CampaignMetricDeliverable[],
  creators: number,
  today: string,
) {
  const roster = groupByCampaign(assignments);
  const work = groupByCampaign(deliverables);
  const progress = campaigns.filter((item) => item.status !== "archived").map((campaign) => ({
    id: campaign.id,
    name: campaign.name,
    status: campaign.status,
    ...campaignProgress(campaign, roster.get(campaign.id) ?? [], work.get(campaign.id) ?? [], today),
  }));
  const active = progress.filter((item) => isActiveCampaign(item.status));
  return {
    campaigns: progress.length,
    active: active.length,
    creators,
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

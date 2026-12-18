import {
  campaignProgressWithEvidence,
  isActiveCampaign,
  localDate,
} from "@isha/agency-domain";
import type { CampaignPulseContext } from "./context.ts";
import { pulseResultSchema, type PulseResult } from "./result.ts";

export class PermanentWorkflowError extends Error {
  readonly failureCode = "worker_error" as const;
}

export function executeCampaignPulse(
  context: CampaignPulseContext,
  signal?: AbortSignal,
): PulseResult {
  void signal;
  if (!isActiveCampaign(context.campaign.status)) {
    throw new PermanentWorkflowError("Campaign is not active");
  }

  const asOf = new Date(context.as_of);
  const today = localDate(asOf, context.timezone);
  const assignments = context.assignment_statuses.map((status) => ({
    campaign_id: context.campaign_id,
    status,
  }));
  const deliverables = context.deliverables.map((item) => ({
    ...item,
    campaign_id: context.campaign_id,
  }));
  const { progress, overdueItems } = campaignProgressWithEvidence(
    {
      id: context.campaign_id,
      status: context.campaign.status,
      name: context.campaign.name,
      ends_on: context.campaign.ends_on,
      creator_target: context.campaign.creator_target,
      deliverable_target: context.campaign.deliverable_target,
    },
    assignments,
    deliverables,
    today,
  );
  const findingKeys: Array<"overdue" | "upcoming" | "attention"> = [];
  if (progress.overdue > 0) findingKeys.push("overdue");
  if (progress.upcoming.length > 0) findingKeys.push("upcoming");
  if (progress.attention.length > 0) findingKeys.push("attention");

  const result = pulseResultSchema.parse({
    summary: `Campaign Pulse for ${today} (${context.timezone}): ${progress.overdue} overdue deliverables, ${progress.upcoming.length} due in the next 7 calendar dates, and ${progress.attention.length} attention flags. No AI explanation was generated.`,
    finding_keys: findingKeys,
    facts: {
      workflow_id: "campaign-pulse",
      calculation: "deterministic",
      explanation_status: "not_generated",
      as_of: context.as_of,
      timezone: context.timezone,
      local_date: today,
      campaign: {
        id: context.campaign_id,
        status: context.campaign.status,
        ends_on: context.campaign.ends_on,
        creator_target: context.campaign.creator_target,
        deliverable_target: context.campaign.deliverable_target,
      },
      counts: {
        roster: progress.roster,
        confirmed: progress.confirmed,
        deliverables: progress.total,
        complete: progress.complete,
        overdue: progress.overdue,
        upcoming: progress.upcoming.length,
      },
      attention: progress.attention,
      evidence: {
        campaign_id: context.campaign_id,
        overdue_deliverable_ids: overdueItems.map((item) => item.id),
        upcoming_deliverable_ids: progress.upcoming.map((item) => item.id),
      },
    },
  });
  if (Buffer.byteLength(JSON.stringify(result), "utf8") > 48 * 1024) {
    throw new PermanentWorkflowError("Campaign Pulse result exceeds the safe output limit");
  }
  return result;
}

export type WorkflowExecutor = (
  context: CampaignPulseContext,
  signal: AbortSignal,
) => PulseResult | Promise<PulseResult>;

export const campaignPulseWorkflowId = "campaign-pulse";

const workflowRegistry: Readonly<Record<string, WorkflowExecutor>> = Object.freeze({
  [campaignPulseWorkflowId]: executeCampaignPulse,
});

export function dispatchWorkflow(
  workflowId: string,
  context: CampaignPulseContext,
  signal: AbortSignal = new AbortController().signal,
) {
  if (!Object.hasOwn(workflowRegistry, workflowId)) {
    throw new PermanentWorkflowError("Unsupported workflow");
  }
  const executor = workflowRegistry[workflowId];
  if (!executor) throw new PermanentWorkflowError("Unsupported workflow");
  return executor(context, signal);
}

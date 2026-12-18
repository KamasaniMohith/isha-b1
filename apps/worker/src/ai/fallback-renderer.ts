import type { AiPulseFinding, AiPulseOutput, FindingType, PriorityLevel } from "./schema.ts";
import type { BuiltAiPulseContext } from "./context-builder.ts";
import type { PulseResult } from "../result.ts";

const FINDING_TYPE_PRECEDENCE: Readonly<Record<FindingType, number>> = {
  campaign_end_elapsed: 0,
  overdue_deliverables: 1,
  near_end_incomplete: 2,
  roster_gap: 3,
  upcoming_deadlines: 4,
  on_track: 5,
};

const PRIORITY_WEIGHT: Readonly<Record<PriorityLevel, number>> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

function firstHandle(
  built: BuiltAiPulseContext,
  bucket: "overdue" | "upcoming" | "open_other",
): string | null {
  for (const item of built.input.evidence_items) {
    if (item.bucket === bucket) return item.handle;
  }
  return null;
}

function makeFinding(
  findingType: FindingType,
  priority: PriorityLevel,
  evidenceHandles: readonly string[],
  rank: number,
): AiPulseFinding {
  switch (findingType) {
    case "campaign_end_elapsed":
      return {
        rank,
        finding_type: findingType,
        priority,
        reason_code: "campaign_end_date_passed",
        permitted_action_type: "escalate_campaign_timeline",
        evidence_handles: [...evidenceHandles],
      };
    case "overdue_deliverables":
      return {
        rank,
        finding_type: findingType,
        priority,
        reason_code: "past_due_open_work",
        permitted_action_type: "review_overdue_deliverables",
        evidence_handles: [...evidenceHandles],
      };
    case "near_end_incomplete":
      return {
        rank,
        finding_type: findingType,
        priority,
        reason_code: "incomplete_work_near_campaign_end",
        permitted_action_type: "escalate_campaign_timeline",
        evidence_handles: [...evidenceHandles],
      };
    case "roster_gap":
      return {
        rank,
        finding_type: findingType,
        priority,
        reason_code: "roster_below_target",
        permitted_action_type: "assign_missing_creators",
        evidence_handles: [...evidenceHandles],
      };
    case "upcoming_deadlines":
      return {
        rank,
        finding_type: findingType,
        priority,
        reason_code: "due_within_7_calendar_days",
        permitted_action_type: "monitor_upcoming_deadlines",
        evidence_handles: [...evidenceHandles],
      };
    case "on_track":
      return {
        rank,
        finding_type: findingType,
        priority,
        reason_code: "all_tracked_metrics_healthy",
        permitted_action_type: "maintain_current_cadence",
        evidence_handles: [...evidenceHandles],
      };
  }
}

/**
 * Renders a closed-enum fallback output entirely from deterministic PulseResult facts
 * and the trusted EvidenceMap built alongside the AI input.
 */
export function renderDeterministicFallback(
  pulseResult: PulseResult,
  built: BuiltAiPulseContext,
): AiPulseOutput {
  const facts = pulseResult.facts;
  const attention = new Set(facts.attention);
  const hasCampaignEndElapsed = attention.has("Campaign end date passed");
  const hasOverdue = facts.counts.overdue > 0;
  const hasUpcoming = facts.counts.upcoming > 0;
  const hasRosterGap = attention.has("Missing creator assignments");
  const hasNearEndIncomplete = attention.has("Incomplete deliverables near campaign end");

  const campaignHandle = ["CAMPAIGN_001"];
  const findings: AiPulseFinding[] = [];

  if (hasCampaignEndElapsed) {
    findings.push(makeFinding(
      "campaign_end_elapsed",
      hasOverdue ? "critical" : "high",
      campaignHandle,
      findings.length + 1,
    ));
  }

  if (hasOverdue) {
    const overdueHandle = firstHandle(built, "overdue");
    const priority: PriorityLevel =
      hasCampaignEndElapsed || facts.counts.overdue >= 2 ? "critical" : "high";
    findings.push(makeFinding(
      "overdue_deliverables",
      priority,
      overdueHandle ? [overdueHandle] : campaignHandle,
      findings.length + 1,
    ));
  }

  if (hasNearEndIncomplete) {
    const openHandle =
      firstHandle(built, "open_other")
      ?? firstHandle(built, "upcoming")
      ?? firstHandle(built, "overdue")
      ?? campaignHandle[0];
    findings.push(makeFinding(
      "near_end_incomplete",
      "high",
      openHandle ? [openHandle] : campaignHandle,
      findings.length + 1,
    ));
  }

  if (hasRosterGap) {
    findings.push(makeFinding("roster_gap", "medium", campaignHandle, findings.length + 1));
  }

  if (hasUpcoming) {
    const upcomingHandle = firstHandle(built, "upcoming");
    findings.push(makeFinding(
      "upcoming_deadlines",
      "medium",
      upcomingHandle ? [upcomingHandle] : campaignHandle,
      findings.length + 1,
    ));
  }

  if (findings.length === 0) {
    findings.push(makeFinding("on_track", "low", campaignHandle, 1));
  }

  findings.sort((a, b) =>
    PRIORITY_WEIGHT[a.priority] - PRIORITY_WEIGHT[b.priority]
    || FINDING_TYPE_PRECEDENCE[a.finding_type] - FINDING_TYPE_PRECEDENCE[b.finding_type]);

  for (let index = 0; index < findings.length; index += 1) {
    findings[index] = { ...findings[index]!, rank: index + 1 };
  }

  return {
    schema_version: "pulse-output-v1",
    overall_priority: findings[0]!.priority,
    findings,
    deprioritized_flags: [],
    optional_commentary: null,
  };
}

export const renderFallback = renderDeterministicFallback;

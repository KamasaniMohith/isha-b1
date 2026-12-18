import { z } from "zod";

export const pulseOutputSchemaVersion = "pulse-output-v1" as const;

export const findingTypeSchema = z.enum([
  "overdue_deliverables",
  "upcoming_deadlines",
  "roster_gap",
  "campaign_end_elapsed",
  "near_end_incomplete",
  "on_track",
]);

export const priorityLevelSchema = z.enum([
  "critical",
  "high",
  "medium",
  "low",
]);

export const reasonCodeSchema = z.enum([
  "past_due_open_work",
  "due_within_7_calendar_days",
  "roster_below_target",
  "campaign_end_date_passed",
  "incomplete_work_near_campaign_end",
  "all_tracked_metrics_healthy",
]);

export const deprioritizedReasonCodeSchema = z.enum([
  "superseded_by_higher_severity_risk",
  "single_low_urgency_item",
  "already_pending_final_publication",
]);

export const permittedActionTypeSchema = z.enum([
  "review_overdue_deliverables",
  "follow_up_creator_manually",
  "complete_pending_reviews",
  "assign_missing_creators",
  "monitor_upcoming_deadlines",
  "escalate_campaign_timeline",
  "maintain_current_cadence",
]);

export const deterministicAttentionFlagSchema = z.enum([
  "Overdue deliverables",
  "Missing creator assignments",
  "Campaign end date passed",
  "Incomplete deliverables near campaign end",
]);

// Permits CAMPAIGN_001 or EVIDENCE_001..EVIDENCE_050 (matching Stage 1's 50-item handle cap).
export const evidenceHandleSchema = z.string().regex(
  /^(CAMPAIGN_001|EVIDENCE_(00[1-9]|0[1-4][0-9]|050))$/,
);

export const aiPulseFindingSchema = z.object({
  rank: z.number().int().min(1).max(5),
  finding_type: findingTypeSchema,
  priority: priorityLevelSchema,
  reason_code: reasonCodeSchema,
  permitted_action_type: permittedActionTypeSchema,
  evidence_handles: z.array(evidenceHandleSchema).min(1).max(10),
}).strict();

export const aiPulseDeprioritizedFlagSchema = z.object({
  flag: deterministicAttentionFlagSchema,
  deprioritized_reason_code: deprioritizedReasonCodeSchema,
}).strict();

/**
 * Versioned structured output contract for Campaign Pulse AI advisory output (`pulse-output-v1`).
 *
 * Commentary policy: `optional_commentary` retains a nullable `1..240` char slot for future
 * schema compatibility, while the initial Task 3 release disables generated commentary
 * (`optional_commentary: null` is enforced at runtime by the Stage 4 validator).
 */
export const aiPulseOutputSchema = z.object({
  schema_version: z.literal(pulseOutputSchemaVersion),
  overall_priority: priorityLevelSchema,
  findings: z.array(aiPulseFindingSchema).min(1).max(5),
  deprioritized_flags: z.array(aiPulseDeprioritizedFlagSchema).max(4),
  optional_commentary: z.string().min(1).max(240).nullable(),
}).strict();

export type FindingType = z.infer<typeof findingTypeSchema>;
export type PriorityLevel = z.infer<typeof priorityLevelSchema>;
export type ReasonCode = z.infer<typeof reasonCodeSchema>;
export type DeprioritizedReasonCode = z.infer<typeof deprioritizedReasonCodeSchema>;
export type PermittedActionType = z.infer<typeof permittedActionTypeSchema>;
export type DeterministicAttentionFlag = z.infer<typeof deterministicAttentionFlagSchema>;
export type AiPulseFinding = z.infer<typeof aiPulseFindingSchema>;
export type AiPulseDeprioritizedFlag = z.infer<typeof aiPulseDeprioritizedFlagSchema>;
export type AiPulseOutput = z.infer<typeof aiPulseOutputSchema>;

export const FORBIDDEN_AI_OUTPUT_KEYS = [
  "reasoning",
  "chain_of_thought",
  "analysis",
] as const;

const forbiddenKeySet = new Set<string>(FORBIDDEN_AI_OUTPUT_KEYS);

/**
 * Recursively detects forbidden reasoning keys (`reasoning`, `chain_of_thought`, `analysis`)
 * at any object or array nesting depth using exact case-insensitive key matching.
 *
 * Returns the first matched key (as present on the object) or `null` if none are found.
 */
export function findForbiddenKey(value: unknown): string | null {
  if (value === null || typeof value !== "object") return null;

  const stack: unknown[] = [value];
  const visited = new WeakSet<object>();

  while (stack.length > 0) {
    const current = stack.pop();
    if (current === null || typeof current !== "object") continue;
    if (visited.has(current)) continue;
    visited.add(current);

    if (Array.isArray(current)) {
      for (let index = current.length - 1; index >= 0; index -= 1) {
        stack.push(current[index]);
      }
      continue;
    }

    for (const [key, nested] of Object.entries(current)) {
      if (forbiddenKeySet.has(key.toLowerCase())) {
        return key;
      }
      stack.push(nested);
    }
  }

  return null;
}

/**
 * Defense-in-depth check returning `true` when `value` contains any forbidden reasoning key
 * at any nesting level inside objects or arrays.
 */
export function containsForbiddenKeys(value: unknown): boolean {
  return findForbiddenKey(value) !== null;
}

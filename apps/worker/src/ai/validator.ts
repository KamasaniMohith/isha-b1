import {
  aiPulseOutputSchema,
  containsForbiddenKeys,
  type AiPulseOutput,
  type DeterministicAttentionFlag,
  type FindingType,
  type PermittedActionType,
  type PriorityLevel,
  type ReasonCode,
} from "./schema.ts";
import {
  campaignEvidenceRef,
  type AiPulseInput,
  type EvidenceMap,
} from "./context-builder.ts";

export const MAX_AI_OUTPUT_BYTES = 16 * 1024;

export type FinishReason = "stop" | "length" | "content_filter" | "other";

export type AiValidationErrorCode =
  | "non_stop_finish_reason"
  | "payload_too_large"
  | "forbidden_reasoning_key"
  | "invalid_schema"
  | "commentary_disabled"
  | "incompatible_enum_combination"
  | "duplicate_evidence_handle"
  | "unknown_evidence_handle"
  | "invalid_evidence_bucket"
  | "missing_deliverable_evidence"
  | "unsupported_finding_type"
  | "invalid_on_track_combination"
  | "invalid_rank_sequence"
  | "duplicate_finding_type"
  | "invalid_priority_order"
  | "invalid_tie_break_order"
  | "mismatched_overall_priority"
  | "mandatory_priority_violation"
  | "duplicate_deprioritized_flag"
  | "invented_attention_flag"
  | "duplicate_flag_representation"
  | "omitted_attention_flag";

export type AiValidationResult =
  | { readonly ok: true; readonly output: AiPulseOutput }
  | { readonly ok: false; readonly errorCode: AiValidationErrorCode };

export const ENUM_COMPATIBILITY_MATRIX: Readonly<Record<FindingType, {
  readonly reasonCode: ReasonCode;
  readonly allowedActions: readonly PermittedActionType[];
}>> = Object.freeze({
  overdue_deliverables: {
    reasonCode: "past_due_open_work",
    allowedActions: [
      "review_overdue_deliverables",
      "follow_up_creator_manually",
      "complete_pending_reviews",
    ],
  },
  upcoming_deadlines: {
    reasonCode: "due_within_7_calendar_days",
    allowedActions: [
      "monitor_upcoming_deadlines",
      "follow_up_creator_manually",
      "complete_pending_reviews",
    ],
  },
  roster_gap: {
    reasonCode: "roster_below_target",
    allowedActions: ["assign_missing_creators"],
  },
  campaign_end_elapsed: {
    reasonCode: "campaign_end_date_passed",
    allowedActions: [
      "escalate_campaign_timeline",
      "review_overdue_deliverables",
      "complete_pending_reviews",
    ],
  },
  near_end_incomplete: {
    reasonCode: "incomplete_work_near_campaign_end",
    allowedActions: [
      "escalate_campaign_timeline",
      "follow_up_creator_manually",
      "complete_pending_reviews",
    ],
  },
  on_track: {
    reasonCode: "all_tracked_metrics_healthy",
    allowedActions: ["maintain_current_cadence"],
  },
});

const PRIORITY_WEIGHT: Readonly<Record<PriorityLevel, number>> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

const FINDING_TYPE_PRECEDENCE: Readonly<Record<FindingType, number>> = {
  campaign_end_elapsed: 0,
  overdue_deliverables: 1,
  near_end_incomplete: 2,
  roster_gap: 3,
  upcoming_deadlines: 4,
  on_track: 5,
};

const ATTENTION_FLAG_TO_FINDING_TYPE: Readonly<Record<DeterministicAttentionFlag, FindingType>> = {
  "Overdue deliverables": "overdue_deliverables",
  "Missing creator assignments": "roster_gap",
  "Campaign end date passed": "campaign_end_elapsed",
  "Incomplete deliverables near campaign end": "near_end_incomplete",
};

function fail(errorCode: AiValidationErrorCode): AiValidationResult {
  return { ok: false, errorCode };
}

/**
 * Validates an untrusted AI candidate output against all 6 deterministic checks
 * in Architecture Section 9.3. Side-effect free; never returns raw candidate content.
 */
export function validateAiPulseOutput(params: {
  readonly candidate: unknown;
  readonly input: AiPulseInput;
  readonly evidenceMap: EvidenceMap;
  readonly finishReason: FinishReason;
}): AiValidationResult {
  const { candidate, input, evidenceMap, finishReason } = params;

  // Check 1: finishReason, payload size, forbidden keys, schema, and first-release commentary rule.
  if (finishReason !== "stop") {
    return fail("non_stop_finish_reason");
  }

  let serializedBytes: number;
  try {
    const serialized = JSON.stringify(candidate);
    if (serialized === undefined) return fail("invalid_schema");
    serializedBytes = Buffer.byteLength(serialized, "utf8");
  } catch {
    return fail("invalid_schema");
  }
  if (serializedBytes > MAX_AI_OUTPUT_BYTES) {
    return fail("payload_too_large");
  }

  if (containsForbiddenKeys(candidate)) {
    return fail("forbidden_reasoning_key");
  }

  const parsed = aiPulseOutputSchema.safeParse(candidate);
  if (!parsed.success) {
    return fail("invalid_schema");
  }
  const output = parsed.data;

  // Check 6 (first-release commentary disabled): reject any non-null commentary.
  if (output.optional_commentary !== null) {
    return fail("commentary_disabled");
  }

  const hasEligibleDeliverables = Object.keys(evidenceMap.items).length > 0;
  const seenFindingTypes = new Set<FindingType>();

  for (let index = 0; index < output.findings.length; index += 1) {
    const finding = output.findings[index]!;

    // Check 4 (rank sequence & duplicate finding types).
    if (finding.rank !== index + 1) {
      return fail("invalid_rank_sequence");
    }
    if (seenFindingTypes.has(finding.finding_type)) {
      return fail("duplicate_finding_type");
    }
    seenFindingTypes.add(finding.finding_type);

    // Check 2: Enum compatibility matrix.
    const matrixRule = ENUM_COMPATIBILITY_MATRIX[finding.finding_type];
    if (
      finding.reason_code !== matrixRule.reasonCode
      || !matrixRule.allowedActions.includes(finding.permitted_action_type)
    ) {
      return fail("incompatible_enum_combination");
    }

    // Check 3: Evidence handle integrity.
    const seenHandles = new Set<string>();
    let hasOverdueDeliverableHandle = false;
    let hasUpcomingDeliverableHandle = false;
    let hasAnyDeliverableHandle = false;

    for (const handle of finding.evidence_handles) {
      if (seenHandles.has(handle)) {
        return fail("duplicate_evidence_handle");
      }
      seenHandles.add(handle);

      if (handle === campaignEvidenceRef) {
        if (evidenceMap.campaign_ref !== campaignEvidenceRef) {
          return fail("unknown_evidence_handle");
        }
        continue;
      }

      if (!Object.hasOwn(evidenceMap.items, handle)) {
        return fail("unknown_evidence_handle");
      }
      const entry = evidenceMap.items[handle];
      if (
        !entry
        || entry.agency_id !== evidenceMap.agency_id
        || entry.campaign_id !== evidenceMap.campaign_id
      ) {
        return fail("unknown_evidence_handle");
      }

      hasAnyDeliverableHandle = true;
      if (entry.bucket === "overdue") hasOverdueDeliverableHandle = true;
      if (entry.bucket === "upcoming") hasUpcomingDeliverableHandle = true;
    }

    if (finding.finding_type === "overdue_deliverables" && !hasOverdueDeliverableHandle) {
      return fail("invalid_evidence_bucket");
    }
    if (finding.finding_type === "upcoming_deadlines" && !hasUpcomingDeliverableHandle) {
      return fail("invalid_evidence_bucket");
    }
    if (finding.finding_type === "near_end_incomplete" && hasEligibleDeliverables && !hasAnyDeliverableHandle) {
      return fail("missing_deliverable_evidence");
    }

    // Check 4 (source consistency).
    if (finding.finding_type === "overdue_deliverables" && input.counts.overdue <= 0) {
      return fail("unsupported_finding_type");
    }
    if (finding.finding_type === "upcoming_deadlines" && input.counts.upcoming <= 0) {
      return fail("unsupported_finding_type");
    }
    if (
      finding.finding_type === "roster_gap"
      && !input.attention_flags.includes("Missing creator assignments")
    ) {
      return fail("unsupported_finding_type");
    }
    if (
      finding.finding_type === "campaign_end_elapsed"
      && !input.attention_flags.includes("Campaign end date passed")
    ) {
      return fail("unsupported_finding_type");
    }
    if (
      finding.finding_type === "near_end_incomplete"
      && !input.attention_flags.includes("Incomplete deliverables near campaign end")
    ) {
      return fail("unsupported_finding_type");
    }
    if (finding.finding_type === "on_track") {
      if (
        input.attention_flags.length > 0
        || input.counts.overdue > 0
        || input.counts.upcoming > 0
        || output.findings.length !== 1
      ) {
        return fail("invalid_on_track_combination");
      }
    }

    // Check 4 (mandatory per-finding priority constraints).
    if (
      (finding.finding_type === "overdue_deliverables" || finding.finding_type === "campaign_end_elapsed")
      && finding.priority !== "critical"
      && finding.priority !== "high"
    ) {
      return fail("mandatory_priority_violation");
    }

    // Check 4 (deterministic priority ordering & tie-breaking).
    if (index > 0) {
      const previous = output.findings[index - 1]!;
      const prevWeight = PRIORITY_WEIGHT[previous.priority];
      const currWeight = PRIORITY_WEIGHT[finding.priority];
      if (prevWeight > currWeight) {
        return fail("invalid_priority_order");
      }
      if (
        prevWeight === currWeight
        && FINDING_TYPE_PRECEDENCE[previous.finding_type] > FINDING_TYPE_PRECEDENCE[finding.finding_type]
      ) {
        return fail("invalid_tie_break_order");
      }
    }
  }

  // Check 4 (overall_priority consistency & mandatory global priority rules).
  if (output.overall_priority !== output.findings[0]!.priority) {
    return fail("mismatched_overall_priority");
  }

  const hasUrgentCondition =
    input.counts.overdue > 0 || input.attention_flags.includes("Campaign end date passed");
  if (hasUrgentCondition && output.overall_priority !== "critical" && output.overall_priority !== "high") {
    return fail("mandatory_priority_violation");
  }

  if (input.attention_flags.length === 0 && input.counts.overdue === 0) {
    if (input.counts.upcoming > 0) {
      if (output.overall_priority !== "medium" && output.overall_priority !== "low") {
        return fail("mandatory_priority_violation");
      }
    } else {
      const onlyFinding = output.findings[0]!;
      if (
        output.overall_priority !== "low"
        || output.findings.length !== 1
        || onlyFinding.finding_type !== "on_track"
        || onlyFinding.priority !== "low"
      ) {
        return fail("mandatory_priority_violation");
      }
    }
  }

  // Check 5: Attention-flag completeness.
  const deprioritizedFlags = new Set<DeterministicAttentionFlag>();
  for (const item of output.deprioritized_flags) {
    if (deprioritizedFlags.has(item.flag)) {
      return fail("duplicate_deprioritized_flag");
    }
    if (!input.attention_flags.includes(item.flag)) {
      return fail("invented_attention_flag");
    }
    deprioritizedFlags.add(item.flag);
  }

  for (const flag of input.attention_flags) {
    const representedInFindings = seenFindingTypes.has(ATTENTION_FLAG_TO_FINDING_TYPE[flag]);
    const inDeprioritized = deprioritizedFlags.has(flag);
    if (representedInFindings && inDeprioritized) {
      return fail("duplicate_flag_representation");
    }
    if (!representedInFindings && !inDeprioritized) {
      return fail("omitted_attention_flag");
    }
  }

  return { ok: true, output };
}

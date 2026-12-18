import { createHash } from "node:crypto";
import { isActiveCampaign } from "@isha/agency-domain";
import { z } from "zod";
import type { CampaignPulseContext } from "../context.ts";
import type { PulseResult } from "../result.ts";
import {
  deterministicAttentionFlagSchema,
  type DeterministicAttentionFlag,
} from "./schema.ts";

export const pulseInputSchemaVersion = "pulse-input-v1" as const;
export const campaignEvidenceRef = "CAMPAIGN_001" as const;
export const MAX_AI_EVIDENCE_ITEMS = 50;
export const MAX_AI_INPUT_BYTES = 16 * 1024;

function isValidIsoCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

const isoDateSchema = z.string().refine(isValidIsoCalendarDate, {
  message: "Invalid ISO calendar date",
});

export const activeCampaignStageSchema = z.enum([
  "planning",
  "sourcing",
  "recruitment",
  "production",
  "review",
  "publishing",
  "reporting",
]);

export const participationStageSchema = z.enum([
  "shortlisted",
  "invited",
  "confirmed",
  "active",
  "completed",
  "declined",
  "archived",
]);

export const deliverableStageSchema = z.enum([
  "pending",
  "submitted",
  "in_review",
  "revision_requested",
  "approved",
  "published",
  "cancelled",
]);

export const openDeliverableStageSchema = z.enum([
  "pending",
  "submitted",
  "in_review",
  "revision_requested",
  "approved",
]);

export const evidenceBucketSchema = z.enum([
  "overdue",
  "upcoming",
  "open_other",
]);

export const deliverableEvidenceHandleSchema = z.string().regex(
  /^EVIDENCE_(00[1-9]|0[1-4][0-9]|050)$/,
);

export const aiPulseInputSchema = z.object({
  schema_version: z.literal(pulseInputSchemaVersion),
  campaign_ref: z.literal(campaignEvidenceRef),
  local_date: isoDateSchema,
  timezone: z.string().min(1).max(100),
  campaign: z.object({
    status: activeCampaignStageSchema,
    ends_on: isoDateSchema.nullable(),
    days_until_end: z.number().int().nullable(),
    creator_target: z.number().int().nonnegative(),
    deliverable_target: z.number().int().nonnegative(),
  }).strict(),
  counts: z.object({
    roster: z.number().int().nonnegative(),
    confirmed: z.number().int().nonnegative(),
    deliverables: z.number().int().nonnegative(),
    complete: z.number().int().nonnegative(),
    overdue: z.number().int().nonnegative(),
    upcoming: z.number().int().nonnegative(),
  }).strict(),
  assignment_status_counts: z.object({
    shortlisted: z.number().int().nonnegative(),
    invited: z.number().int().nonnegative(),
    confirmed: z.number().int().nonnegative(),
    active: z.number().int().nonnegative(),
    completed: z.number().int().nonnegative(),
    declined: z.number().int().nonnegative(),
    archived: z.number().int().nonnegative(),
  }).strict(),
  deliverable_status_counts: z.object({
    pending: z.number().int().nonnegative(),
    submitted: z.number().int().nonnegative(),
    in_review: z.number().int().nonnegative(),
    revision_requested: z.number().int().nonnegative(),
    approved: z.number().int().nonnegative(),
    published: z.number().int().nonnegative(),
    cancelled: z.number().int().nonnegative(),
  }).strict(),
  attention_flags: z.array(deterministicAttentionFlagSchema).max(4),
  evidence_items: z.array(z.object({
    handle: deliverableEvidenceHandleSchema,
    bucket: evidenceBucketSchema,
    status: openDeliverableStageSchema,
    due_on: isoDateSchema,
    days_delta: z.number().int(),
  }).strict()).max(MAX_AI_EVIDENCE_ITEMS),
  evidence_truncated: z.boolean(),
  omitted_evidence_count: z.number().int().nonnegative(),
}).strict();

export type ActiveCampaignStage = z.infer<typeof activeCampaignStageSchema>;
export type ParticipationStage = z.infer<typeof participationStageSchema>;
export type DeliverableStage = z.infer<typeof deliverableStageSchema>;
export type OpenDeliverableStage = z.infer<typeof openDeliverableStageSchema>;
export type EvidenceBucket = z.infer<typeof evidenceBucketSchema>;
export type DeliverableEvidenceHandle = z.infer<typeof deliverableEvidenceHandleSchema>;
export type AiPulseInput = z.infer<typeof aiPulseInputSchema>;

export type EvidenceMapEntry = {
  readonly entity_type: "deliverable";
  readonly entity_id: string;
  readonly agency_id: string;
  readonly campaign_id: string;
  readonly bucket: EvidenceBucket;
  readonly due_on: string;
  readonly status: OpenDeliverableStage;
};

export type EvidenceMap = {
  readonly agency_id: string;
  readonly campaign_id: string;
  readonly run_id: string;
  readonly campaign_ref: typeof campaignEvidenceRef;
  readonly items: Readonly<Record<string, EvidenceMapEntry>>;
};

export type BuiltAiPulseContext = {
  readonly input: AiPulseInput;
  readonly evidenceMap: EvidenceMap;
  readonly contextHash: string;
};

export type ContextBuilderErrorCode =
  | "invalid_source_context"
  | "inactive_campaign"
  | "invalid_local_date"
  | "invalid_timezone"
  | "invalid_campaign_end_date"
  | "invalid_assignment_status"
  | "invalid_deliverable_status"
  | "invalid_deliverable_due_date"
  | "duplicate_deliverable_id"
  | "invalid_attention_flag"
  | "input_too_large";

export class ContextBuilderError extends Error {
  readonly code: ContextBuilderErrorCode;

  constructor(code: ContextBuilderErrorCode, message: string) {
    super(message);
    this.name = "ContextBuilderError";
    this.code = code;
  }
}

const BUCKET_PRIORITY: Readonly<Record<EvidenceBucket, number>> = {
  overdue: 0,
  upcoming: 1,
  open_other: 2,
};

function addCalendarDays(isoDate: string, days: number): string {
  const utc = new Date(`${isoDate}T00:00:00Z`);
  utc.setUTCDate(utc.getUTCDate() + days);
  return utc.toISOString().slice(0, 10);
}

function calendarDayDelta(targetDate: string, baseDate: string): number {
  const targetMs = Date.parse(`${targetDate}T00:00:00Z`);
  const baseMs = Date.parse(`${baseDate}T00:00:00Z`);
  return Math.round((targetMs - baseMs) / 86_400_000);
}

function isValidTimezone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

function isOpenDeliverableStatus(status: DeliverableStage): status is OpenDeliverableStage {
  return status !== "published" && status !== "cancelled";
}

/**
 * Builds a strictly allow-listed `AiPulseInput` (`pulse-input-v1`) and a separate internal
 * `EvidenceMap` from verified `CampaignPulseContext` and deterministic `PulseResult`.
 *
 * Never serializes raw UUIDs, `campaign.name`, `request_text`, `deliverables.kind`,
 * `deliverables.platform`, or arbitrary extra properties into `AiPulseInput`.
 */
export function buildAiPulseContext(
  context: CampaignPulseContext,
  pulseResult: PulseResult,
): BuiltAiPulseContext {
  if (
    pulseResult.facts.campaign.id !== context.campaign_id
    || pulseResult.facts.evidence.campaign_id !== context.campaign_id
    || pulseResult.facts.timezone !== context.timezone
  ) {
    throw new ContextBuilderError("invalid_source_context", "Pulse result does not match campaign context");
  }

  if (!isActiveCampaign(context.campaign.status)) {
    throw new ContextBuilderError("inactive_campaign", "Campaign is not in an active stage");
  }
  const campaignStatusParsed = activeCampaignStageSchema.safeParse(context.campaign.status);
  if (!campaignStatusParsed.success) {
    throw new ContextBuilderError("inactive_campaign", "Campaign stage is not permitted");
  }

  if (!isValidTimezone(context.timezone)) {
    throw new ContextBuilderError("invalid_timezone", "Agency timezone is invalid");
  }

  const localDate = pulseResult.facts.local_date;
  if (!isValidIsoCalendarDate(localDate)) {
    throw new ContextBuilderError("invalid_local_date", "Local date is invalid");
  }

  let endsOn: string | null = null;
  let daysUntilEnd: number | null = null;
  if (context.campaign.ends_on !== null) {
    if (!isValidIsoCalendarDate(context.campaign.ends_on)) {
      throw new ContextBuilderError("invalid_campaign_end_date", "Campaign end date is invalid");
    }
    endsOn = context.campaign.ends_on;
    daysUntilEnd = calendarDayDelta(endsOn, localDate);
  }

  const assignmentCounts: Record<ParticipationStage, number> = {
    shortlisted: 0,
    invited: 0,
    confirmed: 0,
    active: 0,
    completed: 0,
    declined: 0,
    archived: 0,
  };
  for (const rawStatus of context.assignment_statuses) {
    const parsedStatus = participationStageSchema.safeParse(rawStatus);
    if (!parsedStatus.success) {
      throw new ContextBuilderError("invalid_assignment_status", "Unknown assignment status");
    }
    assignmentCounts[parsedStatus.data] += 1;
  }

  const deliverableCounts: Record<DeliverableStage, number> = {
    pending: 0,
    submitted: 0,
    in_review: 0,
    revision_requested: 0,
    approved: 0,
    published: 0,
    cancelled: 0,
  };

  const upcomingCutoff = addCalendarDays(localDate, 6);
  const seenDeliverableIds = new Set<string>();
  const eligible: Array<{
    readonly id: string;
    readonly canonicalId: string;
    readonly bucket: EvidenceBucket;
    readonly status: OpenDeliverableStage;
    readonly due_on: string;
    readonly days_delta: number;
  }> = [];

  for (const deliverable of context.deliverables) {
    const canonicalId = deliverable.id.toLowerCase();
    if (seenDeliverableIds.has(canonicalId)) {
      throw new ContextBuilderError("duplicate_deliverable_id", "Duplicate deliverable identifier");
    }
    seenDeliverableIds.add(canonicalId);

    const parsedStatus = deliverableStageSchema.safeParse(deliverable.status);
    if (!parsedStatus.success) {
      throw new ContextBuilderError("invalid_deliverable_status", "Unknown deliverable status");
    }
    if (!isValidIsoCalendarDate(deliverable.due_on)) {
      throw new ContextBuilderError("invalid_deliverable_due_date", "Deliverable due date is invalid");
    }

    deliverableCounts[parsedStatus.data] += 1;

    if (!isOpenDeliverableStatus(parsedStatus.data)) {
      continue;
    }

    const bucket: EvidenceBucket = deliverable.due_on < localDate
      ? "overdue"
      : deliverable.due_on <= upcomingCutoff
        ? "upcoming"
        : "open_other";

    eligible.push({
      id: deliverable.id,
      canonicalId,
      bucket,
      status: parsedStatus.data,
      due_on: deliverable.due_on,
      days_delta: calendarDayDelta(deliverable.due_on, localDate),
    });
  }

  eligible.sort((a, b) =>
    BUCKET_PRIORITY[a.bucket] - BUCKET_PRIORITY[b.bucket]
    || a.due_on.localeCompare(b.due_on)
    || a.canonicalId.localeCompare(b.canonicalId));

  const attentionFlags: DeterministicAttentionFlag[] = [];
  const seenFlags = new Set<DeterministicAttentionFlag>();
  for (const rawFlag of pulseResult.facts.attention) {
    const parsedFlag = deterministicAttentionFlagSchema.safeParse(rawFlag);
    if (!parsedFlag.success) {
      throw new ContextBuilderError("invalid_attention_flag", "Unknown deterministic attention flag");
    }
    if (!seenFlags.has(parsedFlag.data)) {
      seenFlags.add(parsedFlag.data);
      attentionFlags.push(parsedFlag.data);
    }
  }

  const selected = eligible.slice(0, MAX_AI_EVIDENCE_ITEMS);
  const evidenceTruncated = eligible.length > MAX_AI_EVIDENCE_ITEMS;
  const omittedEvidenceCount = Math.max(0, eligible.length - MAX_AI_EVIDENCE_ITEMS);

  const evidenceItems: AiPulseInput["evidence_items"] = [];
  const evidenceMapItems: Record<string, EvidenceMapEntry> = {};

  for (let index = 0; index < selected.length; index += 1) {
    const item = selected[index]!;
    const handle = `EVIDENCE_${String(index + 1).padStart(3, "0")}`;
    evidenceItems.push({
      handle,
      bucket: item.bucket,
      status: item.status,
      due_on: item.due_on,
      days_delta: item.days_delta,
    });
    evidenceMapItems[handle] = {
      entity_type: "deliverable",
      entity_id: item.id,
      agency_id: context.agency_id,
      campaign_id: context.campaign_id,
      bucket: item.bucket,
      due_on: item.due_on,
      status: item.status,
    };
  }

  const rawAllowListedInput = {
    schema_version: pulseInputSchemaVersion,
    campaign_ref: campaignEvidenceRef,
    local_date: localDate,
    timezone: context.timezone,
    campaign: {
      status: campaignStatusParsed.data,
      ends_on: endsOn,
      days_until_end: daysUntilEnd,
      creator_target: context.campaign.creator_target,
      deliverable_target: context.campaign.deliverable_target,
    },
    counts: {
      roster: pulseResult.facts.counts.roster,
      confirmed: pulseResult.facts.counts.confirmed,
      deliverables: pulseResult.facts.counts.deliverables,
      complete: pulseResult.facts.counts.complete,
      overdue: pulseResult.facts.counts.overdue,
      upcoming: pulseResult.facts.counts.upcoming,
    },
    assignment_status_counts: {
      shortlisted: assignmentCounts.shortlisted,
      invited: assignmentCounts.invited,
      confirmed: assignmentCounts.confirmed,
      active: assignmentCounts.active,
      completed: assignmentCounts.completed,
      declined: assignmentCounts.declined,
      archived: assignmentCounts.archived,
    },
    deliverable_status_counts: {
      pending: deliverableCounts.pending,
      submitted: deliverableCounts.submitted,
      in_review: deliverableCounts.in_review,
      revision_requested: deliverableCounts.revision_requested,
      approved: deliverableCounts.approved,
      published: deliverableCounts.published,
      cancelled: deliverableCounts.cancelled,
    },
    attention_flags: attentionFlags,
    evidence_items: evidenceItems,
    evidence_truncated: evidenceTruncated,
    omitted_evidence_count: omittedEvidenceCount,
  };

  const parsedInput = aiPulseInputSchema.safeParse(rawAllowListedInput);
  if (!parsedInput.success) {
    throw new ContextBuilderError("invalid_source_context", "Allow-listed AI input failed schema validation");
  }

  const serializedInput = JSON.stringify(parsedInput.data);
  if (Buffer.byteLength(serializedInput, "utf8") > MAX_AI_INPUT_BYTES) {
    throw new ContextBuilderError("input_too_large", "Allow-listed AI input exceeds maximum payload size");
  }

  const contextHash = createHash("sha256").update(serializedInput, "utf8").digest("hex");

  return {
    input: parsedInput.data,
    evidenceMap: {
      agency_id: context.agency_id,
      campaign_id: context.campaign_id,
      run_id: context.run_id,
      campaign_ref: campaignEvidenceRef,
      items: Object.freeze(evidenceMapItems),
    },
    contextHash,
  };
}

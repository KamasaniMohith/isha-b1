import { z } from "zod";

const findingKey = z.enum(["overdue", "upcoming", "attention"]);

export const pulseResultSchema = z.object({
  summary: z.string().min(1).max(1_000),
  finding_keys: z.array(findingKey).max(3).refine(
    (keys) => new Set(keys).size === keys.length,
    "finding keys must be unique",
  ),
  facts: z.object({
    workflow_id: z.literal("campaign-pulse"),
    calculation: z.literal("deterministic"),
    explanation_status: z.literal("not_generated"),
    as_of: z.string().datetime({ offset: true }),
    timezone: z.string().min(1).max(100),
    local_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    campaign: z.object({
      id: z.string().uuid(),
      status: z.string().min(1).max(64),
      ends_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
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
    attention: z.array(z.string().min(1).max(100)).max(10),
    evidence: z.object({
      campaign_id: z.string().uuid(),
      overdue_deliverable_ids: z.array(z.string().uuid()).max(5_000),
      upcoming_deliverable_ids: z.array(z.string().uuid()).max(5_000),
    }).strict(),
  }).strict(),
}).strict();

export type PulseResult = z.infer<typeof pulseResultSchema>;

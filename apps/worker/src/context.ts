import { z } from "zod";

const uuid = z.string().uuid();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const campaignPulseContextSchema = z.object({
  run_id: uuid,
  agency_id: uuid,
  actor_id: uuid,
  campaign_id: uuid,
  request_text: z.string().min(1).max(4_000),
  as_of: z.string().datetime({ offset: true }),
  timezone: z.string().min(1).max(100),
  campaign: z.object({
    name: z.string().min(1).max(200),
    status: z.string().min(1).max(64),
    ends_on: date.nullable(),
    creator_target: z.number().int().nonnegative(),
    deliverable_target: z.number().int().nonnegative(),
  }).strict(),
  assignment_statuses: z.array(z.string().min(1).max(64)).max(5_000),
  deliverables: z.array(z.object({
    id: uuid,
    kind: z.string().min(1).max(64),
    platform: z.string().min(1).max(64),
    due_on: date,
    status: z.string().min(1).max(64),
  }).strict()).max(5_000),
}).strict();

export type CampaignPulseContext = z.infer<typeof campaignPulseContextSchema>;

export function parseCampaignPulseContext(value: unknown) {
  return campaignPulseContextSchema.parse(value);
}

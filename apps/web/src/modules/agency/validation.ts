import { z } from "zod";
import { identifier } from "../workspaces/validation";
import { campaignStages, clientStatuses, deliverableStages, participationStages, relationshipStages } from "./model";

const optional = <T extends z.ZodType>(schema: T) => z.preprocess((v) => v === "" || v == null ? null : v, schema.nullable());
const notes = optional(z.string().max(8000));
const text = (max: number) => optional(z.string().max(max));
const name = z.string().min(2, "Enter at least 2 characters.").max(120);
const email = optional(z.string().max(254).email());
const url = optional(z.string().max(2048).url().refine((v) => /^https?:\/\//i.test(v), "Use an HTTP or HTTPS URL."));
const integer = (max: number) => z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(0).max(max));
const date = z.iso.date();

export function canWriteOperations(role: string) {
  return role === "owner" || role === "admin" || role === "manager";
}

export const versionSchema = z.coerce.number().int().positive().max(2147483647);
export const clientInput = z.object({
  name, industry: text(120), website: url, contact_name: text(120), contact_email: email,
  contact_phone: text(60), notes, status: z.enum(clientStatuses),
});
export const campaignInput = z.object({
  name, client_id: identifier, manager_id: optional(identifier), objectives: notes, brief: text(30000),
  starts_on: optional(date), ends_on: optional(date), creator_target: integer(100000), deliverable_target: integer(100000),
}).refine((v) => !v.starts_on || !v.ends_on || v.starts_on <= v.ends_on, "End date must be on or after start date.");
export const creatorInput = z.object({
  name, email, phone: text(60), location: text(160), niche: text(120), tags: text(600),
  followers: optional(integer(2147483647)), engagement_percent: optional(z.string().regex(/^\d{1,3}(\.\d{1,2})?$/).transform(Number).pipe(z.number().min(0).max(100))),
  relationship_owner_id: optional(identifier), notes,
});
export const handleInput = z.object({
  platform: z.string().min(2).max(40),
  handle: z.string().transform((v) => v.replace(/^@+/, "")).pipe(z.string().regex(/^[A-Za-z0-9_.-]{1,160}$/, "Enter the handle without a profile URL.")),
});
export const assignmentInput = z.object({ creator_id: identifier, requirements: notes });
export const assignmentEdit = z.object({ status: z.enum(participationStages), requirements: notes });
export const deliverableInput = z.object({
  kind: z.string().min(2).max(80), platform: z.string().min(2).max(40), description: notes, due_on: date,
});
const eventStages = deliverableStages.filter((stage) => stage !== "pending");
export const deliveryInput = z.object({
  stage: z.enum(eventStages),
  occurred_on: optional(date), url, notes, evidence_label: text(200), evidence_url: url,
}).superRefine((v, ctx) => {
  const needsUrl = v.stage === "submitted" || v.stage === "published";
  if (needsUrl !== Boolean(v.url)) ctx.addIssue({ code: "custom", path: ["url"], message: needsUrl ? "Enter the work or publication URL." : "Use a work URL only when submitting or publishing." });
  if (v.stage === "revision_requested" && !v.notes) ctx.addIssue({ code: "custom", path: ["notes"], message: "Enter the requested changes." });
  if (v.evidence_url && !v.evidence_label) ctx.addIssue({ code: "custom", path: ["evidence_label"], message: "Describe the manual evidence." });
});
export const moneyInput = z.object({
  amount: z.string().regex(/^\d{1,12}(\.\d{1,2})?$/, "Enter a nonnegative amount with up to two decimals.").transform(Number),
  currency: z.string().transform((value) => value.toUpperCase()).pipe(z.string().regex(/^[A-Z]{3}$/, "Enter a three-letter currency code.")),
  terms: notes,
});

export const operationInput = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("client"), id: optional(identifier), version: optional(versionSchema) }),
  z.object({ operation: z.literal("campaign"), id: optional(identifier), version: optional(versionSchema) }),
  z.object({ operation: z.literal("campaignStage"), id: identifier, version: versionSchema, status: z.enum(campaignStages) }),
  z.object({ operation: z.literal("creator"), id: optional(identifier), version: optional(versionSchema), status: z.enum(relationshipStages).optional() }),
  z.object({ operation: z.literal("handle"), creatorId: identifier, id: optional(identifier) }),
  z.object({ operation: z.literal("assignment"), campaignId: identifier, id: optional(identifier), version: optional(versionSchema) }),
  z.object({ operation: z.literal("deliverable"), campaignId: identifier, id: optional(identifier), version: optional(versionSchema) }),
  z.object({ operation: z.literal("deliveryEvent"), campaignId: identifier, id: identifier, version: versionSchema }),
  z.object({ operation: z.literal("budget"), id: identifier, version: optional(versionSchema) }),
  z.object({ operation: z.literal("rate"), id: identifier, version: optional(versionSchema) }),
  z.object({ operation: z.literal("terms"), id: identifier, campaignId: identifier, version: optional(versionSchema) }),
]);

export function fields(form: FormData) {
  return Object.fromEntries(Array.from(form.entries()).filter(([key]) => !key.startsWith("$ACTION_"))
    .map(([key, value]) => [key, typeof value === "string" ? value.trim() : value]));
}

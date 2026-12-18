import { z } from "zod";
import { identifier } from "../workspaces/validation";

const subject = z.string().trim().min(1, "Enter a subject.").max(200);
const body = z.string().trim().min(1, "Enter message text.").max(10000);

export const outreachCandidateInput = z.string().transform((value, context) => {
  const [campaign_id, creator_id, extra] = value.split(":");
  if (!campaign_id || !creator_id || extra !== undefined) {
    context.addIssue({ code: "custom", message: "Choose an assigned creator and campaign." });
    return z.NEVER;
  }
  return { campaign_id, creator_id };
}).pipe(z.object({ campaign_id: identifier, creator_id: identifier }));

export const outreachDraftInput = z.object({
  campaign_id: identifier,
  creator_id: identifier,
  subject,
  body,
});

export const outreachSequenceInput = z.object({
  campaign_id: identifier,
  creator_id: identifier,
  steps: z.array(z.object({
    subject,
    body,
    after_days: z.number().int().min(0).max(365),
  })).min(1).max(10).superRefine((steps, context) => {
    if (steps[0]?.after_days !== 0) {
      context.addIssue({ code: "custom", path: [0, "after_days"], message: "The initial message has no follow-up interval." });
    }
    steps.forEach((step, index) => {
      if (index > 0 && step.after_days < 1) {
        context.addIssue({ code: "custom", path: [index, "after_days"], message: "Follow-ups must be at least one day apart." });
      }
    });
  }),
});

export const messageActionInput = z.object({
  message_id: identifier,
  expected_version: z.coerce.number().int().positive(),
});

export const decisionInput = messageActionInput.extend({
  decision: z.enum(["approved", "rejected"]),
  reason: z.preprocess((value) => value ?? "", z.string().trim().max(2000)),
}).superRefine((value, context) => {
  if (value.decision === "rejected" && !value.reason) {
    context.addIssue({ code: "custom", path: ["reason"], message: "Enter a reason for rejection." });
  }
});

export const sequenceActionInput = z.object({
  sequence_id: identifier,
  action: z.enum(["pause", "resume", "cancel"]),
});

export const simulatedReplyInput = z.object({
  conversation_id: identifier,
  body,
});

export const dueFollowUpInput = z.object({
  sequence_id: identifier,
});

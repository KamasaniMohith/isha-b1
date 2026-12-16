"use server";

import { revalidatePath } from "next/cache";
import type { FormState } from "@/components/form-feedback";
import { getOperationsScope } from "@/modules/agency/queries";
import {
  decisionInput, dueFollowUpInput, messageActionInput, outreachDraftInput, outreachSequenceInput,
  outreachCandidateInput, sequenceActionInput, simulatedReplyInput,
} from "./validation";

function invalid(error: { issues: { path: PropertyKey[]; message: string }[] }): FormState {
  const issue = error.issues[0];
  return { error: issue.path.length ? "Check " + issue.path.join(" ").replaceAll("_", " ") + ". " + issue.message : issue.message };
}

function databaseError(code: string | undefined, fallback: string): FormState {
  const messages: Record<string, string> = {
    "22023": "Check the message content and selected follow-up intervals.",
    "23503": "The selected creator, campaign, or conversation is unavailable.",
    "23505": "This conversation already has an unfinished sequence.",
    "23514": "That action is not available in the current workflow state.",
    "40001": "This record changed. Reload and try again.",
    "42501": "Your current role does not allow this outreach action.",
  };
  if (!code || !messages[code]) throw new Error(fallback);
  return { error: messages[code] };
}

async function outreachScope(agencyId: string) {
  const scope = await getOperationsScope(agencyId);
  if (!scope.canWrite) return { error: { error: "You have read-only access to outreach." } as FormState };
  return { scope };
}

function refresh(agencyId: string) {
  const root = "/workspaces/" + agencyId;
  revalidatePath(root + "/outreach");
  revalidatePath(root + "/approvals");
}

export async function createOutreachDraft(agencyId: string, _previous: FormState, form: FormData): Promise<FormState> {
  const scope = await outreachScope(agencyId);
  if (scope.error) return scope.error;
  const candidate = outreachCandidateInput.safeParse(String(form.get("candidate") ?? ""));
  if (!candidate.success) return invalid(candidate.error);
  const parsed = outreachDraftInput.safeParse({
    ...candidate.data,
    subject: form.get("subject"),
    body: form.get("body"),
  });
  if (!parsed.success) return invalid(parsed.error);
  const { data, error } = await scope.scope.supabase.rpc("create_outreach_draft", {
    p_agency_id: agencyId,
    p_campaign_id: parsed.data.campaign_id,
    p_creator_id: parsed.data.creator_id,
    p_subject: parsed.data.subject,
    p_body: parsed.data.body,
  });
  if (error) return databaseError(error.code, "Unable to create the outreach draft.");
  refresh(agencyId);
  return { message: "Manual draft saved. It has not been approved or sent.", value: data };
}

export async function editOutreachDraft(agencyId: string, _previous: FormState, form: FormData): Promise<FormState> {
  const scope = await outreachScope(agencyId);
  if (scope.error) return scope.error;
  const ids = messageActionInput.safeParse({
    message_id: form.get("message_id"),
    expected_version: form.get("expected_version"),
  });
  const content = outreachDraftInput.pick({ subject: true, body: true }).safeParse({
    subject: form.get("subject"),
    body: form.get("body"),
  });
  if (!ids.success) return invalid(ids.error);
  if (!content.success) return invalid(content.error);
  const { data, error } = await scope.scope.supabase.rpc("edit_outreach_draft", {
    p_agency_id: agencyId,
    p_message_id: ids.data.message_id,
    p_expected_version: ids.data.expected_version,
    p_subject: content.data.subject,
    p_body: content.data.body,
  });
  if (error) return databaseError(error.code, "Unable to edit the outreach draft.");
  refresh(agencyId);
  return { message: "Revised draft saved. Any pending approval was withdrawn; request fresh approval.", value: data };
}

export async function requestOutreachApproval(agencyId: string, _previous: FormState, form: FormData): Promise<FormState> {
  const scope = await outreachScope(agencyId);
  if (scope.error) return scope.error;
  const parsed = messageActionInput.safeParse({
    message_id: form.get("message_id"),
    expected_version: form.get("expected_version"),
  });
  if (!parsed.success) return invalid(parsed.error);
  const { data, error } = await scope.scope.supabase.rpc("request_outreach_approval", {
    p_agency_id: agencyId,
    p_message_id: parsed.data.message_id,
    p_expected_version: parsed.data.expected_version,
  });
  if (error) return databaseError(error.code, "Unable to request message approval.");
  refresh(agencyId);
  return { message: "Message submitted for human approval. Nothing has been sent.", value: data };
}

export async function decideOutreachMessage(agencyId: string, _previous: FormState, form: FormData): Promise<FormState> {
  const scope = await outreachScope(agencyId);
  if (scope.error) return scope.error;
  const parsed = decisionInput.safeParse({
    message_id: form.get("message_id"),
    expected_version: form.get("expected_version"),
    decision: form.get("decision"),
    reason: form.get("reason"),
  });
  if (!parsed.success) return invalid(parsed.error);
  const { data, error } = await scope.scope.supabase.rpc("decide_outreach_message", {
    p_agency_id: agencyId,
    p_message_id: parsed.data.message_id,
    p_expected_version: parsed.data.expected_version,
    p_decision: parsed.data.decision,
    p_reason: parsed.data.reason || null,
  });
  if (error) return databaseError(error.code, "Unable to record the approval decision.");
  refresh(agencyId);
  return { message: parsed.data.decision === "approved"
    ? "Message approved; it still needs a separate simulated send action."
    : "This revision was rejected and cannot be sent. Edit it to create a new draft revision.", value: data };
}

export async function createOutreachSequence(agencyId: string, _previous: FormState, form: FormData): Promise<FormState> {
  const scope = await outreachScope(agencyId);
  if (scope.error) return scope.error;
  const count = Number(form.get("follow_up_count"));
  if (!Number.isInteger(count) || count < 0 || count > 9) return { error: "Choose between zero and nine follow-up steps." };
  const steps = [{
    subject: String(form.get("initial_subject") ?? ""),
    body: String(form.get("initial_body") ?? ""),
    after_days: 0,
  }];
  for (let index = 1; index <= count; index += 1) {
    steps.push({
      subject: String(form.get("follow_up_subject_" + index) ?? ""),
      body: String(form.get("follow_up_body_" + index) ?? ""),
      after_days: Number(form.get("follow_up_days_" + index)),
    });
  }
  const candidate = outreachCandidateInput.safeParse(String(form.get("candidate") ?? ""));
  if (!candidate.success) return invalid(candidate.error);
  const parsed = outreachSequenceInput.safeParse({
    ...candidate.data,
    steps,
  });
  if (!parsed.success) return invalid(parsed.error);
  const { data, error } = await scope.scope.supabase.rpc("create_outreach_sequence", {
    p_agency_id: agencyId,
    p_campaign_id: parsed.data.campaign_id,
    p_creator_id: parsed.data.creator_id,
    p_steps: parsed.data.steps,
  });
  if (error) return databaseError(error.code, "Unable to create the outreach sequence.");
  refresh(agencyId);
  return { message: "Sequence saved with a manual initial draft. No message was sent.", value: data };
}

export async function createDueOutreachFollowUp(agencyId: string, _previous: FormState, form: FormData): Promise<FormState> {
  const scope = await outreachScope(agencyId);
  if (scope.error) return scope.error;
  const parsed = dueFollowUpInput.safeParse({ sequence_id: form.get("sequence_id") });
  if (!parsed.success) return invalid(parsed.error);
  const { data, error } = await scope.scope.supabase.rpc("create_due_outreach_follow_up", {
    p_agency_id: agencyId,
    p_sequence_id: parsed.data.sequence_id,
  });
  if (error) return databaseError(error.code, "Unable to create the follow-up draft.");
  refresh(agencyId);
  return { message: "Follow-up draft created for review. It has not been sent.", value: data };
}

export async function manageOutreachSequence(agencyId: string, _previous: FormState, form: FormData): Promise<FormState> {
  const scope = await outreachScope(agencyId);
  if (scope.error) return scope.error;
  const parsed = sequenceActionInput.safeParse({
    sequence_id: form.get("sequence_id"),
    action: form.get("action"),
  });
  if (!parsed.success) return invalid(parsed.error);
  const { data, error } = await scope.scope.supabase.rpc("manage_outreach_sequence", {
    p_agency_id: agencyId,
    p_sequence_id: parsed.data.sequence_id,
    p_action: parsed.data.action,
  });
  if (error) return databaseError(error.code, "Unable to update the outreach sequence.");
  refresh(agencyId);
  const confirmation = {
    pause: "Sequence paused. No follow-ups will be created while it is paused.",
    resume: "Sequence resumed. Follow-up timing uses the last simulated send timestamp.",
    cancel: "Sequence cancelled. Remaining follow-ups will not be created.",
  }[parsed.data.action];
  return { message: confirmation, value: data };
}

export async function simulateOutreachSend(agencyId: string, _previous: FormState, form: FormData): Promise<FormState> {
  const scope = await outreachScope(agencyId);
  if (scope.error) return scope.error;
  const parsed = messageActionInput.safeParse({
    message_id: form.get("message_id"),
    expected_version: form.get("expected_version"),
  });
  if (!parsed.success) return invalid(parsed.error);
  const { data, error } = await scope.scope.supabase.rpc("simulate_outreach_send", {
    p_agency_id: agencyId,
    p_message_id: parsed.data.message_id,
    p_expected_version: parsed.data.expected_version,
  });
  if (error) return databaseError(error.code, "Unable to record the simulated send.");
  refresh(agencyId);
  return { message: "Simulated send recorded; no external communication occurred.", value: data };
}

export async function recordSimulatedOutreachReply(agencyId: string, _previous: FormState, form: FormData): Promise<FormState> {
  const scope = await outreachScope(agencyId);
  if (scope.error) return scope.error;
  const parsed = simulatedReplyInput.safeParse({
    conversation_id: form.get("conversation_id"),
    body: form.get("body"),
  });
  if (!parsed.success) return invalid(parsed.error);
  const { data, error } = await scope.scope.supabase.rpc("record_simulated_outreach_reply", {
    p_agency_id: agencyId,
    p_conversation_id: parsed.data.conversation_id,
    p_body: parsed.data.body,
  });
  if (error) return databaseError(error.code, "Unable to record the simulated creator response.");
  refresh(agencyId);
  return { message: "Simulated reply recorded; pending follow-ups have stopped.", value: data };
}

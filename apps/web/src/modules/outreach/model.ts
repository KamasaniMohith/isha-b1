export type ConversationStatus = "open" | "awaiting_response" | "responded";
export type MessageDirection = "outbound" | "inbound";
export type MessageState = "draft" | "pending_approval" | "approved" | "rejected" | "simulated_sent" | "received" | "cancelled";
export type SequenceStatus = "draft" | "active" | "paused" | "cancelled" | "completed" | "stopped";
export type ApprovalDecision = "approved" | "rejected";

type TenantRecord = { agency_id: string; id: string; created_at: string };

export type OutreachConversation = TenantRecord & {
  campaign_id: string;
  creator_id: string;
  status: ConversationStatus;
  created_by: string;
  updated_at: string;
};

export type OutreachSequence = TenantRecord & {
  conversation_id: string;
  status: SequenceStatus;
  current_step: number;
  stop_reason: "creator_reply" | "message_rejected" | null;
  created_by: string;
  updated_at: string;
};

export type OutreachSequenceStep = {
  agency_id: string;
  id: string;
  sequence_id: string;
  ordinal: number;
  after_days: number;
  subject: string;
  body: string;
  created_at: string;
};

export type OutreachMessage = TenantRecord & {
  conversation_id: string;
  sequence_id: string | null;
  sequence_step_id: string | null;
  direction: MessageDirection;
  state: MessageState;
  subject: string;
  body: string;
  created_by: string;
  updated_by: string;
  sent_at: string | null;
  updated_at: string;
  version: number;
};

export type OutreachApproval = {
  agency_id: string;
  id: string;
  message_id: string;
  decision: ApprovalDecision;
  reason: string | null;
  payload_snapshot: { subject: string; body: string; version: number };
  message_version: number;
  actor_id: string;
  decided_at: string;
};

export type FollowUpQueueItem = {
  agency_id: string;
  sequence_id: string;
  conversation_id: string;
  campaign_id: string;
  creator_id: string;
  sequence_step_id: string;
  subject: string;
  due_at: string;
  timing: "upcoming" | "due";
};

export type OutreachSequenceStepInput = {
  subject: string;
  body: string;
  after_days: number;
};

export function labelOutreach(value: string) {
  return value.replaceAll("_", " ").replace(/^./, (initial) => initial.toUpperCase());
}

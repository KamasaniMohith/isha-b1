import type { Activity, Assignment, Budget, Campaign, Client, Creator, Deliverable, DeliveryEvent, Handle, Rate, Terms } from "@/modules/agency/model";
import type {
  FollowUpQueueItem, OutreachApproval, OutreachConversation, OutreachMessage, OutreachSequence, OutreachSequenceStep,
} from "@/modules/outreach/model";

export type Role = "owner" | "admin" | "manager" | "viewer";

type ReadOnlyTable<Row> = { Row: Row; Insert: never; Update: never; Relationships: [] };
type OperationTable<Row, Key extends keyof Row, Fields extends keyof Row> = {
  Row: Row;
  Insert: Pick<Row, Key> & Partial<Pick<Row, Fields>>;
  Update: Partial<Pick<Row, Fields>>;
  Relationships: [];
};

export type Database = {
  public: {
    Tables: {
      profiles: ReadOnlyTable<{ id: string; created_at: string }>;
      agencies: ReadOnlyTable<{ id: string; name: string; timezone: string; created_at: string }>;
      memberships: ReadOnlyTable<{ id: string; agency_id: string; user_id: string; role: Role; finance_access: boolean; revoked_at: string | null; created_at: string }>;
      clients: OperationTable<Client, "agency_id" | "name", "name" | "industry" | "website" | "contact_name" | "contact_email" | "contact_phone" | "notes" | "status">;
      campaigns: OperationTable<Campaign, "agency_id" | "client_id" | "name", "name" | "client_id" | "manager_id" | "objectives" | "brief" | "starts_on" | "ends_on" | "creator_target" | "deliverable_target" | "status">;
      creators: OperationTable<Creator, "agency_id" | "name", "name" | "email" | "phone" | "location" | "niche" | "tags" | "followers" | "engagement_percent" | "relationship_owner_id" | "notes" | "status">;
      creator_handles: OperationTable<Handle, "agency_id" | "creator_id" | "platform" | "handle", "platform" | "handle">;
      campaign_creators: OperationTable<Assignment, "agency_id" | "campaign_id" | "creator_id", "requirements" | "status">;
      deliverables: OperationTable<Deliverable, "agency_id" | "campaign_id" | "assignment_id" | "kind" | "platform" | "due_on", "kind" | "platform" | "description" | "due_on">;
      deliverable_history: OperationTable<DeliveryEvent, "agency_id" | "campaign_id" | "deliverable_id" | "stage" | "expected_version", "occurred_on" | "url" | "notes" | "evidence_label" | "evidence_url">;
      campaign_budgets: OperationTable<Budget, "agency_id" | "campaign_id" | "amount" | "currency", "amount" | "currency">;
      creator_rates: OperationTable<Rate, "agency_id" | "creator_id" | "amount" | "currency", "amount" | "currency">;
      assignment_terms: OperationTable<Terms, "agency_id" | "campaign_id" | "assignment_id" | "amount" | "currency", "amount" | "currency" | "terms">;
      operational_activity: ReadOnlyTable<Activity>;
      outreach_conversations: ReadOnlyTable<OutreachConversation>;
      outreach_sequences: ReadOnlyTable<OutreachSequence>;
      outreach_sequence_steps: ReadOnlyTable<OutreachSequenceStep>;
      outreach_messages: ReadOnlyTable<OutreachMessage>;
      outreach_approval_history: ReadOnlyTable<OutreachApproval>;
    };
    Views: {
      outreach_follow_up_queue: { Row: FollowUpQueueItem; Relationships: [] };
    };
    Functions: {
      create_workspace: { Args: { p_name: string; p_request_id: string }; Returns: string };
      update_workspace_membership: {
        Args: { p_agency_id: string; p_user_id: string; p_role: Exclude<Role, "owner"> | null; p_finance_access: boolean };
        Returns: undefined;
      };
      create_creator_profile: {
        Args: { p_agency_id: string; p_name: string; p_platform: string; p_handle: string; p_profile: Record<string, string | number | null> };
        Returns: string;
      };
      operational_assignees: { Args: { p_agency_id: string }; Returns: { user_id: string; role: Role }[] };
      create_outreach_draft: {
        Args: { p_agency_id: string; p_campaign_id: string; p_creator_id: string; p_subject: string; p_body: string };
        Returns: string;
      };
      edit_outreach_draft: {
        Args: { p_agency_id: string; p_message_id: string; p_expected_version: number; p_subject: string; p_body: string };
        Returns: string;
      };
      request_outreach_approval: {
        Args: { p_agency_id: string; p_message_id: string; p_expected_version: number };
        Returns: string;
      };
      decide_outreach_message: {
        Args: { p_agency_id: string; p_message_id: string; p_expected_version: number; p_decision: "approved" | "rejected"; p_reason?: string | null };
        Returns: string;
      };
      create_outreach_sequence: {
        Args: { p_agency_id: string; p_campaign_id: string; p_creator_id: string; p_steps: Json };
        Returns: string;
      };
      create_due_outreach_follow_up: {
        Args: { p_agency_id: string; p_sequence_id: string };
        Returns: string;
      };
      manage_outreach_sequence: {
        Args: { p_agency_id: string; p_sequence_id: string; p_action: "pause" | "resume" | "cancel" };
        Returns: string;
      };
      simulate_outreach_send: {
        Args: { p_agency_id: string; p_message_id: string; p_expected_version: number };
        Returns: string;
      };
      record_simulated_outreach_reply: {
        Args: { p_agency_id: string; p_conversation_id: string; p_body: string };
        Returns: string;
      };
    };
    Enums: { workspace_role: Role };
    CompositeTypes: Record<never, never>;
  };
};

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

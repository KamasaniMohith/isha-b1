import "server-only";

import { notFound } from "next/navigation";
import { getOperationsScope } from "@/modules/agency/queries";
import type { Activity, Assignment, Campaign, Creator } from "@/modules/agency/model";
import type {
  FollowUpQueueItem, OutreachApproval, OutreachConversation, OutreachMessage, OutreachSequence, OutreachSequenceStep,
} from "./model";

type QueryResult<T> = { data: T | null; error: { code: string } | null };

function checked<T>(result: QueryResult<T>): T | null {
  if (result.error) throw new Error("Unable to load outreach operations.");
  return result.data;
}

function required<T>(result: QueryResult<T>): T {
  return checked(result) ?? notFound();
}

async function allRows<T>(page: (start: number, end: number) => PromiseLike<QueryResult<T[]>>) {
  const rows: T[] = [];
  const size = 250;
  for (let start = 0; ; start += size) {
    const batch = checked(await page(start, start + size - 1)) ?? [];
    rows.push(...batch);
    if (batch.length < size) return rows;
  }
}

export type OutreachCandidate = {
  campaign: Campaign;
  creator: Creator;
  handles: string[];
};

export async function listOutreachCandidates(agencyId: string): Promise<OutreachCandidate[]> {
  const { supabase } = await getOperationsScope(agencyId);
  const [campaigns, creators, assignments, handles] = await Promise.all([
    allRows((start, end) => supabase.from("campaigns").select("*").eq("agency_id", agencyId)
      .order("name").range(start, end)),
    allRows((start, end) => supabase.from("creators").select("*").eq("agency_id", agencyId)
      .order("name").range(start, end)),
    allRows((start, end) => supabase.from("campaign_creators").select("campaign_id,creator_id,status")
      .eq("agency_id", agencyId).range(start, end)),
    allRows((start, end) => supabase.from("creator_handles").select("creator_id,platform,handle")
      .eq("agency_id", agencyId).order("platform").range(start, end)),
  ]);
  const campaignById = new Map(campaigns.map((campaign) => [campaign.id, campaign]));
  const creatorById = new Map(creators.map((creator) => [creator.id, creator]));
  const activeCampaigns = new Set(campaigns.filter((campaign) => !["completed", "archived"].includes(campaign.status)).map((item) => item.id));
  const activeCreators = new Set(creators.filter((creator) => creator.status !== "archived").map((item) => item.id));
  const handlesByCreator = new Map<string, string[]>();
  for (const handle of handles) {
    const existing = handlesByCreator.get(handle.creator_id) ?? [];
    existing.push(handle.platform + " @" + handle.handle);
    handlesByCreator.set(handle.creator_id, existing);
  }
  return assignments.filter((assignment) => !["declined", "archived"].includes(assignment.status)
    && activeCampaigns.has(assignment.campaign_id) && activeCreators.has(assignment.creator_id)).flatMap((assignment) => {
    const campaign = campaignById.get(assignment.campaign_id);
    const creator = creatorById.get(assignment.creator_id);
    return campaign && creator ? [{ campaign, creator, handles: handlesByCreator.get(creator.id) ?? [] }] : [];
  });
}

export type OutreachInboxRow = {
  conversation: OutreachConversation;
  creator: Creator;
  campaign: Campaign;
  latestMessage: OutreachMessage | null;
  pendingCount: number;
};

export async function listOutreachInbox(agencyId: string): Promise<OutreachInboxRow[]> {
  const { supabase } = await getOperationsScope(agencyId);
  const [conversations, creators, campaigns, messages] = await Promise.all([
    allRows((start, end) => supabase.from("outreach_conversations").select("*").eq("agency_id", agencyId)
      .order("updated_at", { ascending: false }).range(start, end)),
    allRows((start, end) => supabase.from("creators").select("*").eq("agency_id", agencyId).order("name").range(start, end)),
    allRows((start, end) => supabase.from("campaigns").select("*").eq("agency_id", agencyId).order("name").range(start, end)),
    allRows((start, end) => supabase.from("outreach_messages").select("*").eq("agency_id", agencyId)
      .order("created_at", { ascending: false }).range(start, end)),
  ]);
  const creatorById = new Map(creators.map((creator) => [creator.id, creator]));
  const campaignById = new Map(campaigns.map((campaign) => [campaign.id, campaign]));
  const messagesByConversation = new Map<string, OutreachMessage[]>();
  for (const message of messages) {
    const existing = messagesByConversation.get(message.conversation_id) ?? [];
    existing.push(message);
    messagesByConversation.set(message.conversation_id, existing);
  }
  return conversations.flatMap((conversation) => {
    const creator = creatorById.get(conversation.creator_id);
    const campaign = campaignById.get(conversation.campaign_id);
    if (!creator || !campaign) return [];
    const thread = messagesByConversation.get(conversation.id) ?? [];
    return [{
      conversation,
      creator,
      campaign,
      latestMessage: thread[0] ?? null,
      pendingCount: thread.filter((message) => message.state === "pending_approval").length,
    }];
  });
}

export async function getOutreachConversation(agencyId: string, conversationId: string) {
  const { supabase } = await getOperationsScope(agencyId);
  const conversation = required<OutreachConversation>(await supabase.from("outreach_conversations").select("*")
    .eq("agency_id", agencyId).eq("id", conversationId).maybeSingle());
  const [messages, sequences, activity, creators, campaigns, assignment] = await Promise.all([
    allRows((start, end) => supabase.from("outreach_messages").select("*").eq("agency_id", agencyId)
      .eq("conversation_id", conversationId).order("created_at").range(start, end)),
    allRows((start, end) => supabase.from("outreach_sequences").select("*").eq("agency_id", agencyId)
      .eq("conversation_id", conversationId).order("created_at", { ascending: false }).range(start, end)),
    supabase.from("operational_activity").select("*").eq("agency_id", agencyId)
      .eq("campaign_id", conversation.campaign_id).order("created_at", { ascending: false }).limit(100),
    supabase.from("creators").select("*").eq("agency_id", agencyId).eq("id", conversation.creator_id).maybeSingle(),
    supabase.from("campaigns").select("*").eq("agency_id", agencyId).eq("id", conversation.campaign_id).maybeSingle(),
    supabase.from("campaign_creators").select("*").eq("agency_id", agencyId)
      .eq("campaign_id", conversation.campaign_id).eq("creator_id", conversation.creator_id).maybeSingle(),
  ]);
  const sequenceIds = new Set(sequences.map((sequence) => sequence.id));
  const messageIds = messages.map((message) => message.id);
  const [steps, approvals, creator, campaign, campaignAssignment] = await Promise.all([
    sequenceIds.size
      ? allRows((start, end) => supabase.from("outreach_sequence_steps").select("*").eq("agency_id", agencyId)
        .in("sequence_id", [...sequenceIds]).order("ordinal").range(start, end))
      : Promise.resolve([]),
    messageIds.length
      ? allRows((start, end) => supabase.from("outreach_approval_history").select("*").eq("agency_id", agencyId)
        .in("message_id", messageIds).order("decided_at", { ascending: false }).range(start, end))
      : Promise.resolve([]),
    required<Creator>(creators),
    required<Campaign>(campaigns),
    required<Assignment>(assignment),
  ]);
  return {
    conversation,
    creator,
    campaign,
    assignment: campaignAssignment,
    messages,
    sequences,
    steps,
    approvals: approvals as OutreachApproval[],
    activity: (checked(activity) ?? []) as Activity[],
  };
}

export type ApprovalQueueRow = {
  message: OutreachMessage;
  conversation: OutreachConversation;
  creator: Creator;
  campaign: Campaign;
};

export async function listPendingOutreachApprovals(agencyId: string): Promise<ApprovalQueueRow[]> {
  const { supabase } = await getOperationsScope(agencyId);
  const [messages, conversations, creators, campaigns] = await Promise.all([
    allRows((start, end) => supabase.from("outreach_messages").select("*").eq("agency_id", agencyId)
      .eq("state", "pending_approval").order("created_at").range(start, end)),
    allRows((start, end) => supabase.from("outreach_conversations").select("*").eq("agency_id", agencyId).range(start, end)),
    allRows((start, end) => supabase.from("creators").select("*").eq("agency_id", agencyId).range(start, end)),
    allRows((start, end) => supabase.from("campaigns").select("*").eq("agency_id", agencyId).range(start, end)),
  ]);
  const conversationById = new Map(conversations.map((conversation) => [conversation.id, conversation]));
  const creatorById = new Map(creators.map((creator) => [creator.id, creator]));
  const campaignById = new Map(campaigns.map((campaign) => [campaign.id, campaign]));
  return messages.flatMap((message) => {
    const conversation = conversationById.get(message.conversation_id);
    const creator = conversation ? creatorById.get(conversation.creator_id) : undefined;
    const campaign = conversation ? campaignById.get(conversation.campaign_id) : undefined;
    return conversation && creator && campaign ? [{ message, conversation, creator, campaign }] : [];
  });
}

export type FollowUpManagerData = {
  queue: FollowUpQueueItem[];
  sequences: OutreachSequence[];
  steps: OutreachSequenceStep[];
  messages: OutreachMessage[];
  conversations: OutreachConversation[];
  creators: Creator[];
  campaigns: Campaign[];
};

export async function getFollowUpManager(agencyId: string): Promise<FollowUpManagerData> {
  const { supabase } = await getOperationsScope(agencyId);
  const [queue, sequences, steps, messages, conversations, creators, campaigns] = await Promise.all([
    allRows((start, end) => supabase.from("outreach_follow_up_queue").select("*").eq("agency_id", agencyId)
      .order("due_at").range(start, end)),
    allRows((start, end) => supabase.from("outreach_sequences").select("*").eq("agency_id", agencyId)
      .order("updated_at", { ascending: false }).range(start, end)),
    allRows((start, end) => supabase.from("outreach_sequence_steps").select("*").eq("agency_id", agencyId).range(start, end)),
    allRows((start, end) => supabase.from("outreach_messages").select("*").eq("agency_id", agencyId).range(start, end)),
    allRows((start, end) => supabase.from("outreach_conversations").select("*").eq("agency_id", agencyId).range(start, end)),
    allRows((start, end) => supabase.from("creators").select("*").eq("agency_id", agencyId).range(start, end)),
    allRows((start, end) => supabase.from("campaigns").select("*").eq("agency_id", agencyId).range(start, end)),
  ]);
  return { queue, sequences, steps, messages, conversations, creators, campaigns };
}

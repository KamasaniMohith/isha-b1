export const clientStatuses = ["active", "inactive", "archived"] as const;
export const campaignStages = ["draft", "planning", "sourcing", "recruitment", "production", "review", "publishing", "reporting", "completed", "archived"] as const;
export const relationshipStages = ["discovered", "shortlisted", "contacted", "responded", "negotiating", "confirmed", "active", "previous", "archived"] as const;
export const participationStages = ["shortlisted", "invited", "confirmed", "active", "completed", "declined", "archived"] as const;
export const deliverableStages = ["pending", "submitted", "in_review", "revision_requested", "approved", "published", "cancelled"] as const;

export type CampaignStage = typeof campaignStages[number];
export type DeliverableStage = typeof deliverableStages[number];
export type ParticipationStage = typeof participationStages[number];

type Tenant = { agency_id: string };
type Record = Tenant & { id: string; created_at: string };
type Mutable = { updated_at: string; version: number };

export type Client = Record & Mutable & {
  name: string; industry: string | null; website: string | null; contact_name: string | null;
  contact_email: string | null; contact_phone: string | null; notes: string | null; status: typeof clientStatuses[number];
};
export type Campaign = Record & Mutable & {
  name: string; client_id: string; manager_id: string | null; objectives: string | null; brief: string | null;
  starts_on: string | null; ends_on: string | null; creator_target: number; deliverable_target: number; status: CampaignStage;
};
export type Creator = Record & Mutable & {
  name: string; email: string | null; phone: string | null; location: string | null; niche: string | null; tags: string | null;
  followers: number | null; engagement_percent: number | null; relationship_owner_id: string | null; notes: string | null;
  status: typeof relationshipStages[number];
};
export type Handle = Record & { creator_id: string; platform: string; handle: string; platform_key: string; handle_key: string };
export type Assignment = Record & Mutable & { campaign_id: string; creator_id: string; requirements: string | null; status: ParticipationStage };
export type Deliverable = Record & Mutable & {
  campaign_id: string; assignment_id: string; kind: string; platform: string; description: string | null; due_on: string; status: DeliverableStage; revision: number;
};
export type DeliveryEvent = Tenant & {
  id: string; campaign_id: string; deliverable_id: string; stage: Exclude<DeliverableStage, "pending">;
  expected_version: number; revision: number; actor_id: string; recorded_at: string; occurred_on: string | null;
  url: string | null; notes: string | null; evidence_label: string | null; evidence_url: string | null;
};
export type Money = Tenant & Mutable & { amount: number; currency: string; created_at: string };
export type Budget = Money & { campaign_id: string };
export type Rate = Money & { creator_id: string };
export type Terms = Money & { campaign_id: string; assignment_id: string; terms: string | null };
export type Activity = Record & {
  campaign_id: string | null; entity_type: string; entity_id: string; actor_id: string; action: string;
  previous_state: string | null; state: string | null;
};

export const deliverableTransitions = {
  pending: ["submitted", "cancelled"],
  submitted: ["in_review", "revision_requested", "approved", "cancelled"],
  in_review: ["revision_requested", "approved", "cancelled"],
  revision_requested: ["submitted", "cancelled"],
  approved: ["published", "cancelled"],
  published: [],
  cancelled: [],
} as const satisfies { [stage in DeliverableStage]: readonly Exclude<DeliverableStage, "pending">[] };

export const deliveryLabels = {
  submitted: "Submit work", in_review: "Start review", revision_requested: "Request revision",
  approved: "Approve work", published: "Mark published", cancelled: "Cancel deliverable",
} as const;

export function label(value: string) {
  return value.replaceAll("_", " ").replace(/^./, (initial) => initial.toUpperCase());
}

export function nextCampaignStage(stage: CampaignStage) {
  const next = campaignStages[campaignStages.indexOf(stage) + 1];
  return next === "archived" ? undefined : next;
}

export function isRosterMember(status: ParticipationStage) {
  return status !== "archived" && status !== "declined";
}

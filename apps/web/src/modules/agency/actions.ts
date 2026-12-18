"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import type { FormState } from "@/components/form-feedback";
import { requireSession } from "@/modules/auth/session";
import { getWorkspace } from "@/modules/workspaces/queries";
import { identifier } from "@/modules/workspaces/validation";
import {
  assignmentEdit, assignmentInput, campaignInput, canWriteOperations, clientInput, creatorInput,
  deliverableInput, deliveryInput, fields, handleInput, moneyInput, operationInput,
} from "./validation";

export type OperationScope = {
  operation: "client" | "campaign" | "campaignStage" | "creator" | "handle" | "assignment" | "deliverable" | "deliveryEvent" | "budget" | "rate" | "terms";
  id?: string;
  campaignId?: string;
  creatorId?: string;
  version?: number;
};

type Result = {
  data: { id: string } | { agency_id: string } | string | null;
  error: { code: string; details?: string | null } | null;
};

export async function saveOperation(agencyId: string, scope: OperationScope, _previous: FormState, form: FormData): Promise<FormState> {
  const { membership } = await getWorkspace(agencyId);
  if (!canWriteOperations(membership.role)) return { error: "You have read-only access to agency operations." };

  const input = fields(form);
  const parsedScope = operationInput.safeParse({ ...scope, status: input.status });
  if (!parsedScope.success) return { error: "Reload the form and try again." };
  const op = parsedScope.data;
  if ((op.operation === "budget" || op.operation === "rate" || op.operation === "terms") && !membership.finance_access) {
    return { error: "Finance access is required." };
  }

  const { supabase } = await requireSession();
  const root = "/workspaces/" + agencyId;
  let result: Result;
  let destination: string | undefined;
  let changedCampaign = "campaignId" in op ? op.campaignId : undefined;
  try {
    switch (op.operation) {
      case "client": {
        const data = clientInput.parse(input);
        result = op.id
          ? await supabase.from("clients").update(data).eq("agency_id", agencyId).eq("id", op.id).eq("version", op.version ?? 0).select("id").maybeSingle()
          : await supabase.from("clients").insert({ agency_id: agencyId, ...data }).select("id").single();
        if (!op.id && result.data && typeof result.data !== "string" && "id" in result.data) destination = root + "/campaigns/clients/" + result.data.id;
        break;
      }
      case "campaign": {
        const data = campaignInput.parse(input);
        result = op.id
          ? await supabase.from("campaigns").update(data).eq("agency_id", agencyId).eq("id", op.id).eq("version", op.version ?? 0).select("id").maybeSingle()
          : await supabase.from("campaigns").insert({ agency_id: agencyId, ...data }).select("id").single();
        if (result.data && typeof result.data !== "string" && "id" in result.data) {
          changedCampaign = result.data.id;
          if (!op.id) destination = root + "/campaigns/" + result.data.id;
        }
        break;
      }
      case "campaignStage": {
        changedCampaign = op.id;
        result = await supabase.from("campaigns").update({ status: op.status }).eq("agency_id", agencyId).eq("id", op.id)
          .eq("version", op.version).select("id").maybeSingle();
        break;
      }
      case "creator": {
        const data = creatorInput.parse(input);
        if (op.id) {
          result = await supabase.from("creators").update({ ...data, status: op.status }).eq("agency_id", agencyId)
            .eq("id", op.id).eq("version", op.version ?? 0).select("id").maybeSingle();
        } else {
          const identity = handleInput.parse(input);
          const { name, ...profile } = data;
          result = await supabase.rpc("create_creator_profile", {
            p_agency_id: agencyId, p_name: name, p_platform: identity.platform, p_handle: identity.handle, p_profile: profile,
          });
          if (typeof result.data === "string") destination = root + "/creators/" + result.data;
        }
        break;
      }
      case "handle": {
        const data = handleInput.parse(input);
        result = op.id
          ? await supabase.from("creator_handles").update(data).eq("agency_id", agencyId).eq("creator_id", op.creatorId).eq("id", op.id).select("id").maybeSingle()
          : await supabase.from("creator_handles").insert({ ...data, agency_id: agencyId, creator_id: op.creatorId }).select("id").single();
        break;
      }
      case "assignment":
        result = op.id
          ? await supabase.from("campaign_creators").update(assignmentEdit.parse(input)).eq("agency_id", agencyId)
            .eq("campaign_id", op.campaignId).eq("id", op.id).eq("version", op.version ?? 0).select("id").maybeSingle()
          : await supabase.from("campaign_creators").insert({ ...assignmentInput.parse(input), agency_id: agencyId, campaign_id: op.campaignId }).select("id").single();
        break;
      case "deliverable": {
        const data = deliverableInput.parse(input);
        result = op.id
          ? await supabase.from("deliverables").update(data).eq("agency_id", agencyId).eq("campaign_id", op.campaignId)
            .eq("id", op.id).eq("version", op.version ?? 0).select("id").maybeSingle()
          : await supabase.from("deliverables").insert({ ...data, agency_id: agencyId, campaign_id: op.campaignId, assignment_id: identifier.parse(input.assignment_id) }).select("id").single();
        break;
      }
      case "deliveryEvent":
        result = await supabase.from("deliverable_history").insert({
          ...deliveryInput.parse(input), agency_id: agencyId, campaign_id: op.campaignId, deliverable_id: op.id, expected_version: op.version,
        }).select("id").single();
        break;
      case "budget": {
        const { amount, currency } = moneyInput.parse(input);
        result = op.version
          ? await supabase.from("campaign_budgets").update({ amount, currency }).eq("agency_id", agencyId).eq("campaign_id", op.id).eq("version", op.version).select("agency_id").maybeSingle()
          : await supabase.from("campaign_budgets").insert({ agency_id: agencyId, campaign_id: op.id, amount, currency }).select("agency_id").single();
        changedCampaign = op.id;
        break;
      }
      case "rate": {
        const { amount, currency } = moneyInput.parse(input);
        result = op.version
          ? await supabase.from("creator_rates").update({ amount, currency }).eq("agency_id", agencyId).eq("creator_id", op.id).eq("version", op.version).select("agency_id").maybeSingle()
          : await supabase.from("creator_rates").insert({ agency_id: agencyId, creator_id: op.id, amount, currency }).select("agency_id").single();
        break;
      }
      case "terms": {
        const data = moneyInput.parse(input);
        result = op.version
          ? await supabase.from("assignment_terms").update(data).eq("agency_id", agencyId).eq("campaign_id", op.campaignId).eq("assignment_id", op.id).eq("version", op.version).select("agency_id").maybeSingle()
          : await supabase.from("assignment_terms").insert({ ...data, agency_id: agencyId, campaign_id: op.campaignId, assignment_id: op.id }).select("agency_id").single();
        break;
      }
    }
  } catch (error) {
    if (error instanceof ZodError) {
      const issue = error.issues[0];
      return { error: issue.path.length ? "Check " + issue.path.join(" ").replaceAll("_", " ") + ". " + issue.message : issue.message };
    }
    throw error;
  }

  if (result.error) {
    if (result.error.code === "23514") {
      switch (result.error.details) {
        case "campaign_open_deliverables":
          return { error: op.operation === "campaignStage" && op.status === "archived"
            ? "Publish or cancel all open deliverables before archiving this campaign."
            : "Publish or cancel all open deliverables before completing this campaign." };
        case "campaign_stage_order":
          return { error: "Campaigns advance one stage at a time. Reload to see the current stage." };
        case "campaign_archived":
          return { error: "This campaign is archived. Its history is still available." };
        case "campaign_deliverables_closed":
          return { error: "New deliverables cannot be added to a completed campaign." };
      }
    }
    const messages: Record<string, string> = {
      "23505": "This record already exists. Reload before retrying.",
      "23503": "The selected record is unavailable in this workspace and campaign.",
      "23514": "This change is invalid for the current state. Check the dates, selected records, and lifecycle stage.",
      "40001": "This record changed. Reload and try again.",
      "42501": "Your current permissions do not allow this change.",
    };
    return { error: messages[result.error.code] ?? "Unable to save the record. Try again." };
  }
  if (!result.data) return { error: "The record changed or is unavailable. Reload and try again." };

  revalidatePath(root);
  revalidatePath(root + "/campaigns");
  revalidatePath(root + "/campaigns/clients");
  revalidatePath(root + "/creators");
  if (changedCampaign) revalidatePath(root + "/campaigns/" + changedCampaign);
  if (op.operation === "client" && op.id) revalidatePath(root + "/campaigns/clients/" + op.id);
  if (op.operation === "creator" && op.id) revalidatePath(root + "/creators/" + op.id);
  if (op.operation === "handle") revalidatePath(root + "/creators/" + op.creatorId);
  if (op.operation === "rate") revalidatePath(root + "/creators/" + op.id);
  if (destination) redirect(destination);
  return { message: "Saved." };
}

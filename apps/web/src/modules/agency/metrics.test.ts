import { describe, expect, it } from "vitest";
import { campaignProgress, localDate, workspaceMetrics } from "./metrics";
import { nextCampaignStage } from "./model";
import { canWriteOperations, deliveryInput, handleInput, moneyInput } from "./validation";

const campaign = { id: "spring", name: "Spring", status: "planning", ends_on: "2026-03-13", creator_target: 2, deliverable_target: 4 } as const;
const assignments = [
  { campaign_id: "spring", status: "confirmed" },
  { campaign_id: "spring", status: "declined" },
] as const;
const work = [
  { id: "past", campaign_id: "spring", status: "revision_requested", kind: "Review", due_on: "2026-03-07" },
  { id: "today", campaign_id: "spring", status: "approved", kind: "Clip", due_on: "2026-03-08" },
  { id: "seven", campaign_id: "spring", status: "pending", kind: "Story", due_on: "2026-03-15" },
  { id: "eight", campaign_id: "spring", status: "pending", kind: "Caption", due_on: "2026-03-16" },
  { id: "done", campaign_id: "spring", status: "published", kind: "Clip", due_on: "2026-03-07" },
  { id: "cancel", campaign_id: "spring", status: "cancelled", kind: "Clip", due_on: "2026-03-07" },
] as const;

describe("agency operation metrics", () => {
  it("uses calendar dates for deadlines, includes day seven, and separates approved from recorded publication", () => {
    const progress = campaignProgress(campaign, assignments, work, "2026-03-08");
    expect(progress).toMatchObject({
      roster: 1, confirmed: 1, total: 5, complete: 1, overdue: 1,
      attention: ["Overdue deliverables", "Missing creator assignments", "Incomplete deliverables near campaign end"],
    });
    expect(progress.upcoming.map((item) => item.id)).toEqual(["today", "seven"]);
    expect(localDate(new Date("2026-03-08T03:00:00Z"), "America/New_York")).toBe("2026-03-07");
    expect(localDate(new Date("2026-03-08T03:00:00Z"), "Asia/Kolkata")).toBe("2026-03-08");
  });

  it("omits archived campaigns, preserves zeros, and counts overdue work for active campaigns", () => {
    const result = workspaceMetrics([campaign, { ...campaign, id: "draft", status: "draft" }, { ...campaign, id: "archived", status: "archived" }],
      assignments, [...work, { ...work[0], campaign_id: "archived" }], 0, "2026-03-08");
    expect(result).toMatchObject({ campaigns: 2, active: 1, creators: 0, complete: 1, deliverables: 5, overdue: 1 });
    expect(result.attention).toHaveLength(1);
    expect(workspaceMetrics([], [], [], 0, "2026-03-08").complete).toBe(0);
  });
});

describe("agency operation validation", () => {
  it("preserves read-only viewers and forward lifecycle controls", () => {
    expect(canWriteOperations("viewer")).toBe(false);
    expect(canWriteOperations("manager")).toBe(true);
    expect(nextCampaignStage("planning")).toBe("sourcing");
    expect(nextCampaignStage("completed")).toBeUndefined();
  });

  it("accepts normalized handles and valid financial inputs", () => {
    expect(handleInput.parse({ platform: "Instagram", handle: "@name" }).handle).toBe("name");
    expect(handleInput.safeParse({ platform: "Instagram", handle: "https://example.test/name" }).success).toBe(false);
    expect(moneyInput.parse({ amount: "0", currency: "usd" })).toMatchObject({ amount: 0, currency: "USD" });
    expect(moneyInput.safeParse({ amount: "1.234", currency: "USD" }).success).toBe(false);
  });

  it("requires evidence URLs for submission and publication and notes for revision requests", () => {
    expect(deliveryInput.safeParse({ stage: "published", url: "javascript:alert(1)" }).success).toBe(false);
    expect(deliveryInput.safeParse({ stage: "submitted", url: "https://example.test/work" }).success).toBe(true);
    expect(deliveryInput.safeParse({ stage: "revision_requested" }).success).toBe(false);
    expect(deliveryInput.safeParse({ stage: "revision_requested", notes: "Make revisions" }).success).toBe(true);
  });
});

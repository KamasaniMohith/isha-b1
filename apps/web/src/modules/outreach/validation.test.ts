import { describe, expect, it } from "vitest";
import {
  decisionInput, outreachCandidateInput, outreachSequenceInput,
} from "./validation";

const campaignId = "11111111-1111-4111-8111-111111111111";
const creatorId = "22222222-2222-4222-8222-222222222222";

describe("outreach validation", () => {
  it("accepts only a well-formed campaign and creator selection", () => {
    expect(outreachCandidateInput.parse(campaignId + ":" + creatorId)).toEqual({
      campaign_id: campaignId,
      creator_id: creatorId,
    });
    expect(outreachCandidateInput.safeParse(campaignId + ":" + creatorId + ":extra").success).toBe(false);
    expect(outreachCandidateInput.safeParse("not-a-campaign:" + creatorId).success).toBe(false);
  });

  it("requires a manual initial message and positive follow-up intervals", () => {
    expect(outreachSequenceInput.safeParse({
      campaign_id: campaignId,
      creator_id: creatorId,
      steps: [{ subject: "Hello", body: "A manual note", after_days: 0 }],
    }).success).toBe(true);
    expect(outreachSequenceInput.safeParse({
      campaign_id: campaignId,
      creator_id: creatorId,
      steps: [{ subject: "Hello", body: "A manual note", after_days: 1 }],
    }).success).toBe(false);
    expect(outreachSequenceInput.safeParse({
      campaign_id: campaignId,
      creator_id: creatorId,
      steps: [
        { subject: "Hello", body: "A manual note", after_days: 0 },
        { subject: "Follow-up", body: "A second manual note", after_days: 0 },
      ],
    }).success).toBe(false);
  });

  it("caps a sequence at ten steps and each interval at one year", () => {
    const steps = Array.from({ length: 10 }, (_, index) => ({
      subject: "Message " + index,
      body: "Manual copy",
      after_days: index === 0 ? 0 : 365,
    }));
    expect(outreachSequenceInput.safeParse({ campaign_id: campaignId, creator_id: creatorId, steps }).success).toBe(true);
    expect(outreachSequenceInput.safeParse({
      campaign_id: campaignId,
      creator_id: creatorId,
      steps: [...steps, { subject: "Too many", body: "Manual copy", after_days: 1 }],
    }).success).toBe(false);
  });

  it("requires a reason to reject a message", () => {
    expect(decisionInput.safeParse({
      message_id: creatorId,
      expected_version: "1",
      decision: "rejected",
      reason: "",
    }).success).toBe(false);
    expect(decisionInput.safeParse({
      message_id: creatorId,
      expected_version: "1",
      decision: "approved",
    }).success).toBe(true);
    expect(decisionInput.safeParse({
      message_id: creatorId,
      expected_version: "1",
      decision: "approved",
      reason: null,
    }).success).toBe(true);
  });
});

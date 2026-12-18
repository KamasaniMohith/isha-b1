import assert from "node:assert/strict";
import test from "node:test";
import {
  aiPulseOutputSchema,
  containsForbiddenKeys,
  findForbiddenKey,
  FORBIDDEN_AI_OUTPUT_KEYS,
  pulseOutputSchemaVersion,
} from "../src/ai/schema.ts";

function buildValidPayload(overrides = {}) {
  return {
    schema_version: "pulse-output-v1",
    overall_priority: "high",
    findings: [
      {
        rank: 1,
        finding_type: "overdue_deliverables",
        priority: "high",
        reason_code: "past_due_open_work",
        permitted_action_type: "review_overdue_deliverables",
        evidence_handles: ["EVIDENCE_001"],
      },
    ],
    deprioritized_flags: [],
    optional_commentary: null,
    ...overrides,
  };
}

test("valid payloads cover every finding type, handle boundary, and commentary null default", () => {
  assert.equal(pulseOutputSchemaVersion, "pulse-output-v1");

  const validSingleCases = [
    buildValidPayload(),
    buildValidPayload({
      overall_priority: "medium",
      findings: [
        {
          rank: 1,
          finding_type: "upcoming_deadlines",
          priority: "medium",
          reason_code: "due_within_7_calendar_days",
          permitted_action_type: "monitor_upcoming_deadlines",
          evidence_handles: ["EVIDENCE_001", "EVIDENCE_050"],
        },
      ],
    }),
    buildValidPayload({
      overall_priority: "medium",
      findings: [
        {
          rank: 1,
          finding_type: "roster_gap",
          priority: "medium",
          reason_code: "roster_below_target",
          permitted_action_type: "assign_missing_creators",
          evidence_handles: ["CAMPAIGN_001"],
        },
      ],
    }),
    buildValidPayload({
      overall_priority: "critical",
      findings: [
        {
          rank: 1,
          finding_type: "campaign_end_elapsed",
          priority: "critical",
          reason_code: "campaign_end_date_passed",
          permitted_action_type: "escalate_campaign_timeline",
          evidence_handles: ["CAMPAIGN_001"],
        },
      ],
    }),
    buildValidPayload({
      overall_priority: "high",
      findings: [
        {
          rank: 1,
          finding_type: "near_end_incomplete",
          priority: "high",
          reason_code: "incomplete_work_near_campaign_end",
          permitted_action_type: "complete_pending_reviews",
          evidence_handles: ["EVIDENCE_010"],
        },
      ],
    }),
    buildValidPayload({
      overall_priority: "low",
      findings: [
        {
          rank: 1,
          finding_type: "on_track",
          priority: "low",
          reason_code: "all_tracked_metrics_healthy",
          permitted_action_type: "maintain_current_cadence",
          evidence_handles: ["CAMPAIGN_001"],
        },
      ],
    }),
  ];

  for (const payload of validSingleCases) {
    const parsed = aiPulseOutputSchema.parse(payload);
    assert.equal(parsed.optional_commentary, null);
  }

  const multiFindingPayload = buildValidPayload({
    overall_priority: "critical",
    findings: [
      {
        rank: 1,
        finding_type: "campaign_end_elapsed",
        priority: "critical",
        reason_code: "campaign_end_date_passed",
        permitted_action_type: "escalate_campaign_timeline",
        evidence_handles: ["CAMPAIGN_001"],
      },
      {
        rank: 2,
        finding_type: "overdue_deliverables",
        priority: "critical",
        reason_code: "past_due_open_work",
        permitted_action_type: "follow_up_creator_manually",
        evidence_handles: ["EVIDENCE_001", "EVIDENCE_002", "EVIDENCE_003"],
      },
      {
        rank: 3,
        finding_type: "near_end_incomplete",
        priority: "high",
        reason_code: "incomplete_work_near_campaign_end",
        permitted_action_type: "complete_pending_reviews",
        evidence_handles: ["EVIDENCE_004"],
      },
      {
        rank: 4,
        finding_type: "roster_gap",
        priority: "medium",
        reason_code: "roster_below_target",
        permitted_action_type: "assign_missing_creators",
        evidence_handles: ["CAMPAIGN_001"],
      },
      {
        rank: 5,
        finding_type: "upcoming_deadlines",
        priority: "low",
        reason_code: "due_within_7_calendar_days",
        permitted_action_type: "monitor_upcoming_deadlines",
        evidence_handles: [
          "EVIDENCE_005", "EVIDENCE_006", "EVIDENCE_007", "EVIDENCE_008", "EVIDENCE_009",
          "EVIDENCE_010", "EVIDENCE_011", "EVIDENCE_012", "EVIDENCE_013", "EVIDENCE_050",
        ],
      },
    ],
    deprioritized_flags: [
      { flag: "Overdue deliverables", deprioritized_reason_code: "superseded_by_higher_severity_risk" },
      { flag: "Missing creator assignments", deprioritized_reason_code: "single_low_urgency_item" },
      { flag: "Campaign end date passed", deprioritized_reason_code: "already_pending_final_publication" },
      { flag: "Incomplete deliverables near campaign end", deprioritized_reason_code: "superseded_by_higher_severity_risk" },
    ],
  });

  const parsedMulti = aiPulseOutputSchema.parse(multiFindingPayload);
  assert.equal(parsedMulti.findings.length, 5);
  assert.equal(parsedMulti.deprioritized_flags.length, 4);
});

test("schema rejects invalid versions, missing fields, and extra keys at any level", () => {
  assert.equal(aiPulseOutputSchema.safeParse(buildValidPayload({ schema_version: "pulse-output-v2" })).success, false);
  assert.equal(aiPulseOutputSchema.safeParse(buildValidPayload({ schema_version: "" })).success, false);

  for (const key of ["schema_version", "overall_priority", "findings", "deprioritized_flags", "optional_commentary"]) {
    const missing = { ...buildValidPayload() };
    delete missing[key];
    assert.equal(aiPulseOutputSchema.safeParse(missing).success, false, `missing top-level ${key} must fail`);
  }

  assert.equal(aiPulseOutputSchema.safeParse(buildValidPayload({ extra_top: true })).success, false);

  const extraInFinding = buildValidPayload();
  extraInFinding.findings[0].extra_nested = "nope";
  assert.equal(aiPulseOutputSchema.safeParse(extraInFinding).success, false);

  const extraInDeprioritized = buildValidPayload({
    deprioritized_flags: [
      { flag: "Overdue deliverables", deprioritized_reason_code: "single_low_urgency_item", extra: 1 },
    ],
  });
  assert.equal(aiPulseOutputSchema.safeParse(extraInDeprioritized).success, false);
});

test("schema rejects invalid enums, ranks, array bounds, handle formats, commentary bounds, and types", () => {
  assert.equal(aiPulseOutputSchema.safeParse(buildValidPayload({ overall_priority: "urgent" })).success, false);

  const badEnums = [
    { finding_type: "unknown_finding" },
    { priority: "urgent" },
    { reason_code: "arbitrary_reason" },
    { permitted_action_type: "send_email" },
  ];
  for (const override of badEnums) {
    const payload = buildValidPayload();
    Object.assign(payload.findings[0], override);
    assert.equal(aiPulseOutputSchema.safeParse(payload).success, false);
  }

  for (const badRank of [0, 6, -1, 1.5, "1"]) {
    const payload = buildValidPayload();
    payload.findings[0].rank = badRank;
    assert.equal(aiPulseOutputSchema.safeParse(payload).success, false, `rank=${String(badRank)} must fail`);
  }

  assert.equal(aiPulseOutputSchema.safeParse(buildValidPayload({ findings: [] })).success, false);

  const sixFindings = Array.from({ length: 6 }, (_, index) => ({
    rank: Math.min(index + 1, 5),
    finding_type: "overdue_deliverables",
    priority: "high",
    reason_code: "past_due_open_work",
    permitted_action_type: "review_overdue_deliverables",
    evidence_handles: ["EVIDENCE_001"],
  }));
  assert.equal(aiPulseOutputSchema.safeParse(buildValidPayload({ findings: sixFindings })).success, false);

  const emptyHandles = buildValidPayload();
  emptyHandles.findings[0].evidence_handles = [];
  assert.equal(aiPulseOutputSchema.safeParse(emptyHandles).success, false);

  const elevenHandles = buildValidPayload();
  elevenHandles.findings[0].evidence_handles = Array.from(
    { length: 11 },
    (_, index) => `EVIDENCE_${String(index + 1).padStart(3, "0")}`,
  );
  assert.equal(aiPulseOutputSchema.safeParse(elevenHandles).success, false);

  for (const badHandle of [
    "CAMPAIGN_002",
    "EVIDENCE_000",
    "EVIDENCE_051",
    "EVIDENCE_999",
    "EVIDENCE_1",
    "EVIDENCE_0001",
    "11111111-1111-4111-8111-111111111111",
    "",
  ]) {
    const payload = buildValidPayload();
    payload.findings[0].evidence_handles = [badHandle];
    assert.equal(aiPulseOutputSchema.safeParse(payload).success, false, `handle=${badHandle} must fail`);
  }

  assert.equal(aiPulseOutputSchema.safeParse(buildValidPayload({
    deprioritized_flags: [
      { flag: "Unknown flag", deprioritized_reason_code: "single_low_urgency_item" },
    ],
  })).success, false);

  assert.equal(aiPulseOutputSchema.safeParse(buildValidPayload({
    deprioritized_flags: Array.from({ length: 5 }, () => ({
      flag: "Overdue deliverables",
      deprioritized_reason_code: "single_low_urgency_item",
    })),
  })).success, false);

  assert.equal(aiPulseOutputSchema.safeParse(buildValidPayload({ optional_commentary: "" })).success, false);
  assert.equal(aiPulseOutputSchema.safeParse(buildValidPayload({ optional_commentary: "x".repeat(241) })).success, false);
  assert.equal(aiPulseOutputSchema.safeParse(buildValidPayload({ optional_commentary: 42 })).success, false);
  assert.equal(aiPulseOutputSchema.safeParse(buildValidPayload({ findings: ["not-an-object"] })).success, false);
  assert.equal(aiPulseOutputSchema.safeParse(buildValidPayload({ deprioritized_flags: [null] })).success, false);
});

test("future compatibility: schema structurally permits non-null commentary <= 240 chars (Stage 4 disables it at runtime)", () => {
  // Structural compatibility check only; Stage 4 runtime validation rejects non-null commentary in release 1.
  const payload = buildValidPayload({ optional_commentary: "x".repeat(240) });
  const parsed = aiPulseOutputSchema.parse(payload);
  assert.equal(parsed.optional_commentary?.length, 240);
});

test("forbidden-key helper detects reasoning, chain_of_thought, and analysis at any nesting depth case-insensitively", () => {
  assert.deepEqual(FORBIDDEN_AI_OUTPUT_KEYS, ["reasoning", "chain_of_thought", "analysis"]);

  assert.equal(containsForbiddenKeys({ reasoning: "step 1" }), true);
  assert.equal(findForbiddenKey({ chain_of_thought: "hidden" }), "chain_of_thought");
  assert.equal(containsForbiddenKeys({ nested: { deep: { analysis: "secret" } } }), true);
  assert.equal(containsForbiddenKeys({ items: [{ ok: true }, { nested: [{ reasoning: "in array" }] }] }), true);

  assert.equal(containsForbiddenKeys({ Reasoning: "mixed case" }), true);
  assert.equal(containsForbiddenKeys({ nested: [{ CHAIN_OF_THOUGHT: "upper" }] }), true);
  assert.equal(containsForbiddenKeys({ nested: { Analysis: "title case" } }), true);

  assert.equal(containsForbiddenKeys(null), false);
  assert.equal(containsForbiddenKeys("reasoning"), false);
  assert.equal(containsForbiddenKeys({
    reasoning_note: "allowed substring",
    meta_analysis: "allowed substring",
    chain_of_thought_version: 1,
    findings: [{ evidence_handles: ["EVIDENCE_001"] }],
  }), false);
  assert.equal(containsForbiddenKeys(buildValidPayload()), false);
});

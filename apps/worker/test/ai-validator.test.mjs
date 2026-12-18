import assert from "node:assert/strict";
import test from "node:test";
import { executeCampaignPulse } from "../src/campaign-pulse.ts";
import { parseCampaignPulseContext } from "../src/context.ts";
import { buildAiPulseContext } from "../src/ai/context-builder.ts";
import { validateAiPulseOutput } from "../src/ai/validator.ts";

function setupScenario({
  status = "production",
  ends_on = "2026-03-25",
  creator_target = 2,
  deliverable_target = 3,
  assignment_statuses = ["confirmed", "active"],
  deliverables = [],
} = {}) {
  const context = parseCampaignPulseContext({
    run_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    agency_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    actor_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    campaign_id: "11111111-1111-4111-8111-111111111111",
    request_text: "Check campaign pulse.",
    as_of: "2026-03-10T15:00:00.000Z",
    timezone: "UTC",
    campaign: {
      name: "Synthetic Campaign",
      status,
      ends_on,
      creator_target,
      deliverable_target,
    },
    assignment_statuses,
    deliverables,
  });
  const pulse = executeCampaignPulse(context);
  return buildAiPulseContext(context, pulse);
}

test("validator accepts valid single and multi-finding payloads with compatible enums and flag coverage", () => {
  // 1. On track
  const onTrack = setupScenario({
    deliverables: [
      { id: "d0000001-0001-4000-8000-000000000001", kind: "reel", platform: "ig", due_on: "2026-03-08", status: "published" },
    ],
  });
  const onTrackResult = validateAiPulseOutput({
    candidate: {
      schema_version: "pulse-output-v1",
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
      deprioritized_flags: [],
      optional_commentary: null,
    },
    input: onTrack.input,
    evidenceMap: onTrack.evidenceMap,
    finishReason: "stop",
  });
  assert.equal(onTrackResult.ok, true);

  // 2. Multi-finding with tie-break precedence and deprioritized flag
  const complex = setupScenario({
    ends_on: "2026-03-05",
    creator_target: 4,
    deliverable_target: 4,
    assignment_statuses: ["confirmed"],
    deliverables: [
      { id: "d0000001-0001-4000-8000-000000000001", kind: "reel", platform: "ig", due_on: "2026-03-07", status: "pending" },
      { id: "d0000001-0001-4000-8000-000000000002", kind: "post", platform: "ig", due_on: "2026-03-12", status: "submitted" },
    ],
  });
  const complexResult = validateAiPulseOutput({
    candidate: {
      schema_version: "pulse-output-v1",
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
          permitted_action_type: "review_overdue_deliverables",
          evidence_handles: ["EVIDENCE_001"],
        },
        {
          rank: 3,
          finding_type: "upcoming_deadlines",
          priority: "medium",
          reason_code: "due_within_7_calendar_days",
          permitted_action_type: "monitor_upcoming_deadlines",
          evidence_handles: ["EVIDENCE_002"],
        },
      ],
      deprioritized_flags: [
        {
          flag: "Missing creator assignments",
          deprioritized_reason_code: "superseded_by_higher_severity_risk",
        },
      ],
      optional_commentary: null,
    },
    input: complex.input,
    evidenceMap: complex.evidenceMap,
    finishReason: "stop",
  });
  assert.equal(complexResult.ok, true);

  // 3. near_end_incomplete with deliverable evidence
  const nearEnd = setupScenario({
    ends_on: "2026-03-14",
    deliverable_target: 2,
    deliverables: [
      { id: "d0000001-0001-4000-8000-000000000001", kind: "reel", platform: "ig", due_on: "2026-03-20", status: "pending" },
    ],
  });
  const nearEndResult = validateAiPulseOutput({
    candidate: {
      schema_version: "pulse-output-v1",
      overall_priority: "high",
      findings: [
        {
          rank: 1,
          finding_type: "near_end_incomplete",
          priority: "high",
          reason_code: "incomplete_work_near_campaign_end",
          permitted_action_type: "escalate_campaign_timeline",
          evidence_handles: ["EVIDENCE_001"],
        },
      ],
      deprioritized_flags: [],
      optional_commentary: null,
    },
    input: nearEnd.input,
    evidenceMap: nearEnd.evidenceMap,
    finishReason: "stop",
  });
  assert.equal(nearEndResult.ok, true);
});

test("validator rejects incompatible enum combinations, bad evidence handles, and wrong buckets", () => {
  const scenario = setupScenario({
    creator_target: 3,
    assignment_statuses: ["confirmed"],
    deliverables: [
      { id: "d0000001-0001-4000-8000-000000000001", kind: "reel", platform: "ig", due_on: "2026-03-07", status: "pending" },
      { id: "d0000001-0001-4000-8000-000000000002", kind: "post", platform: "ig", due_on: "2026-03-12", status: "pending" },
    ],
  });

  // Individually valid enums, incompatible reason_code
  assert.deepEqual(
    validateAiPulseOutput({
      candidate: {
        schema_version: "pulse-output-v1",
        overall_priority: "high",
        findings: [{
          rank: 1,
          finding_type: "overdue_deliverables",
          priority: "high",
          reason_code: "roster_below_target",
          permitted_action_type: "review_overdue_deliverables",
          evidence_handles: ["EVIDENCE_001"],
        }],
        deprioritized_flags: [{ flag: "Missing creator assignments", deprioritized_reason_code: "single_low_urgency_item" }],
        optional_commentary: null,
      },
      input: scenario.input,
      evidenceMap: scenario.evidenceMap,
      finishReason: "stop",
    }),
    { ok: false, errorCode: "incompatible_enum_combination" },
  );

  // Individually valid enums, incompatible permitted_action_type
  assert.deepEqual(
    validateAiPulseOutput({
      candidate: {
        schema_version: "pulse-output-v1",
        overall_priority: "high",
        findings: [{
          rank: 1,
          finding_type: "overdue_deliverables",
          priority: "high",
          reason_code: "past_due_open_work",
          permitted_action_type: "maintain_current_cadence",
          evidence_handles: ["EVIDENCE_001"],
        }],
        deprioritized_flags: [{ flag: "Missing creator assignments", deprioritized_reason_code: "single_low_urgency_item" }],
        optional_commentary: null,
      },
      input: scenario.input,
      evidenceMap: scenario.evidenceMap,
      finishReason: "stop",
    }),
    { ok: false, errorCode: "incompatible_enum_combination" },
  );

  // Unknown evidence handle not in EvidenceMap
  assert.deepEqual(
    validateAiPulseOutput({
      candidate: {
        schema_version: "pulse-output-v1",
        overall_priority: "high",
        findings: [{
          rank: 1,
          finding_type: "overdue_deliverables",
          priority: "high",
          reason_code: "past_due_open_work",
          permitted_action_type: "review_overdue_deliverables",
          evidence_handles: ["EVIDENCE_050"],
        }],
        deprioritized_flags: [{ flag: "Missing creator assignments", deprioritized_reason_code: "single_low_urgency_item" }],
        optional_commentary: null,
      },
      input: scenario.input,
      evidenceMap: scenario.evidenceMap,
      finishReason: "stop",
    }),
    { ok: false, errorCode: "unknown_evidence_handle" },
  );

  // Duplicate evidence handles in one finding
  assert.deepEqual(
    validateAiPulseOutput({
      candidate: {
        schema_version: "pulse-output-v1",
        overall_priority: "high",
        findings: [{
          rank: 1,
          finding_type: "overdue_deliverables",
          priority: "high",
          reason_code: "past_due_open_work",
          permitted_action_type: "review_overdue_deliverables",
          evidence_handles: ["EVIDENCE_001", "EVIDENCE_001"],
        }],
        deprioritized_flags: [{ flag: "Missing creator assignments", deprioritized_reason_code: "single_low_urgency_item" }],
        optional_commentary: null,
      },
      input: scenario.input,
      evidenceMap: scenario.evidenceMap,
      finishReason: "stop",
    }),
    { ok: false, errorCode: "duplicate_evidence_handle" },
  );

  // Overdue finding citing upcoming handle (wrong bucket)
  assert.deepEqual(
    validateAiPulseOutput({
      candidate: {
        schema_version: "pulse-output-v1",
        overall_priority: "high",
        findings: [{
          rank: 1,
          finding_type: "overdue_deliverables",
          priority: "high",
          reason_code: "past_due_open_work",
          permitted_action_type: "review_overdue_deliverables",
          evidence_handles: ["EVIDENCE_002"],
        }],
        deprioritized_flags: [{ flag: "Missing creator assignments", deprioritized_reason_code: "single_low_urgency_item" }],
        optional_commentary: null,
      },
      input: scenario.input,
      evidenceMap: scenario.evidenceMap,
      finishReason: "stop",
    }),
    { ok: false, errorCode: "invalid_evidence_bucket" },
  );

  // near_end_incomplete citing CAMPAIGN_001 alone when deliverable evidence exists
  const nearEnd = setupScenario({
    ends_on: "2026-03-14",
    deliverable_target: 2,
    deliverables: [
      { id: "d0000001-0001-4000-8000-000000000001", kind: "reel", platform: "ig", due_on: "2026-03-20", status: "pending" },
    ],
  });
  assert.deepEqual(
    validateAiPulseOutput({
      candidate: {
        schema_version: "pulse-output-v1",
        overall_priority: "high",
        findings: [{
          rank: 1,
          finding_type: "near_end_incomplete",
          priority: "high",
          reason_code: "incomplete_work_near_campaign_end",
          permitted_action_type: "escalate_campaign_timeline",
          evidence_handles: ["CAMPAIGN_001"],
        }],
        deprioritized_flags: [],
        optional_commentary: null,
      },
      input: nearEnd.input,
      evidenceMap: nearEnd.evidenceMap,
      finishReason: "stop",
    }),
    { ok: false, errorCode: "missing_deliverable_evidence" },
  );
});

test("validator rejects ordering, tie-break, rank, overall_priority, and mandatory priority violations", () => {
  const scenario = setupScenario({
    ends_on: "2026-03-05",
    creator_target: 3,
    assignment_statuses: ["confirmed"],
    deliverables: [
      { id: "d0000001-0001-4000-8000-000000000001", kind: "reel", platform: "ig", due_on: "2026-03-07", status: "pending" },
    ],
  });

  // Wrong tie-break order: overdue_deliverables before campaign_end_elapsed at equal critical priority
  assert.deepEqual(
    validateAiPulseOutput({
      candidate: {
        schema_version: "pulse-output-v1",
        overall_priority: "critical",
        findings: [
          {
            rank: 1,
            finding_type: "overdue_deliverables",
            priority: "critical",
            reason_code: "past_due_open_work",
            permitted_action_type: "review_overdue_deliverables",
            evidence_handles: ["EVIDENCE_001"],
          },
          {
            rank: 2,
            finding_type: "campaign_end_elapsed",
            priority: "critical",
            reason_code: "campaign_end_date_passed",
            permitted_action_type: "escalate_campaign_timeline",
            evidence_handles: ["CAMPAIGN_001"],
          },
        ],
        deprioritized_flags: [{ flag: "Missing creator assignments", deprioritized_reason_code: "superseded_by_higher_severity_risk" }],
        optional_commentary: null,
      },
      input: scenario.input,
      evidenceMap: scenario.evidenceMap,
      finishReason: "stop",
    }),
    { ok: false, errorCode: "invalid_tie_break_order" },
  );

  // Wrong priority order: high before critical
  assert.deepEqual(
    validateAiPulseOutput({
      candidate: {
        schema_version: "pulse-output-v1",
        overall_priority: "high",
        findings: [
          {
            rank: 1,
            finding_type: "campaign_end_elapsed",
            priority: "high",
            reason_code: "campaign_end_date_passed",
            permitted_action_type: "escalate_campaign_timeline",
            evidence_handles: ["CAMPAIGN_001"],
          },
          {
            rank: 2,
            finding_type: "overdue_deliverables",
            priority: "critical",
            reason_code: "past_due_open_work",
            permitted_action_type: "review_overdue_deliverables",
            evidence_handles: ["EVIDENCE_001"],
          },
        ],
        deprioritized_flags: [{ flag: "Missing creator assignments", deprioritized_reason_code: "superseded_by_higher_severity_risk" }],
        optional_commentary: null,
      },
      input: scenario.input,
      evidenceMap: scenario.evidenceMap,
      finishReason: "stop",
    }),
    { ok: false, errorCode: "invalid_priority_order" },
  );

  // Non-sequential rank
  assert.deepEqual(
    validateAiPulseOutput({
      candidate: {
        schema_version: "pulse-output-v1",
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
            rank: 3,
            finding_type: "overdue_deliverables",
            priority: "high",
            reason_code: "past_due_open_work",
            permitted_action_type: "review_overdue_deliverables",
            evidence_handles: ["EVIDENCE_001"],
          },
        ],
        deprioritized_flags: [{ flag: "Missing creator assignments", deprioritized_reason_code: "superseded_by_higher_severity_risk" }],
        optional_commentary: null,
      },
      input: scenario.input,
      evidenceMap: scenario.evidenceMap,
      finishReason: "stop",
    }),
    { ok: false, errorCode: "invalid_rank_sequence" },
  );

  // Duplicate finding_type
  assert.deepEqual(
    validateAiPulseOutput({
      candidate: {
        schema_version: "pulse-output-v1",
        overall_priority: "critical",
        findings: [
          {
            rank: 1,
            finding_type: "overdue_deliverables",
            priority: "critical",
            reason_code: "past_due_open_work",
            permitted_action_type: "review_overdue_deliverables",
            evidence_handles: ["EVIDENCE_001"],
          },
          {
            rank: 2,
            finding_type: "overdue_deliverables",
            priority: "high",
            reason_code: "past_due_open_work",
            permitted_action_type: "follow_up_creator_manually",
            evidence_handles: ["EVIDENCE_001"],
          },
        ],
        deprioritized_flags: [],
        optional_commentary: null,
      },
      input: scenario.input,
      evidenceMap: scenario.evidenceMap,
      finishReason: "stop",
    }),
    { ok: false, errorCode: "duplicate_finding_type" },
  );

  // Mismatched overall_priority
  assert.deepEqual(
    validateAiPulseOutput({
      candidate: {
        schema_version: "pulse-output-v1",
        overall_priority: "high",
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
        deprioritized_flags: [
          { flag: "Overdue deliverables", deprioritized_reason_code: "superseded_by_higher_severity_risk" },
          { flag: "Missing creator assignments", deprioritized_reason_code: "superseded_by_higher_severity_risk" },
        ],
        optional_commentary: null,
      },
      input: scenario.input,
      evidenceMap: scenario.evidenceMap,
      finishReason: "stop",
    }),
    { ok: false, errorCode: "mismatched_overall_priority" },
  );

  // Mandatory priority violation: overdue finding given medium priority
  assert.deepEqual(
    validateAiPulseOutput({
      candidate: {
        schema_version: "pulse-output-v1",
        overall_priority: "medium",
        findings: [
          {
            rank: 1,
            finding_type: "overdue_deliverables",
            priority: "medium",
            reason_code: "past_due_open_work",
            permitted_action_type: "review_overdue_deliverables",
            evidence_handles: ["EVIDENCE_001"],
          },
        ],
        deprioritized_flags: [],
        optional_commentary: null,
      },
      input: scenario.input,
      evidenceMap: scenario.evidenceMap,
      finishReason: "stop",
    }),
    { ok: false, errorCode: "mandatory_priority_violation" },
  );

  // Upcoming-only campaign given critical overall_priority
  const upcomingOnly = setupScenario({
    deliverables: [
      { id: "d0000001-0001-4000-8000-000000000001", kind: "reel", platform: "ig", due_on: "2026-03-12", status: "pending" },
    ],
  });
  assert.deepEqual(
    validateAiPulseOutput({
      candidate: {
        schema_version: "pulse-output-v1",
        overall_priority: "critical",
        findings: [
          {
            rank: 1,
            finding_type: "upcoming_deadlines",
            priority: "critical",
            reason_code: "due_within_7_calendar_days",
            permitted_action_type: "monitor_upcoming_deadlines",
            evidence_handles: ["EVIDENCE_001"],
          },
        ],
        deprioritized_flags: [],
        optional_commentary: null,
      },
      input: upcomingOnly.input,
      evidenceMap: upcomingOnly.evidenceMap,
      finishReason: "stop",
    }),
    { ok: false, errorCode: "mandatory_priority_violation" },
  );
});

test("validator rejects attention-flag omissions, inventions, duplicates, commentary, forbidden keys, and oversized payloads", () => {
  const scenario = setupScenario({
    creator_target: 3,
    assignment_statuses: ["confirmed"],
    deliverables: [
      { id: "d0000001-0001-4000-8000-000000000001", kind: "reel", platform: "ig", due_on: "2026-03-07", status: "pending" },
    ],
  });

  // Omitted attention flag ("Missing creator assignments" neither in findings nor deprioritized_flags)
  assert.deepEqual(
    validateAiPulseOutput({
      candidate: {
        schema_version: "pulse-output-v1",
        overall_priority: "high",
        findings: [{
          rank: 1,
          finding_type: "overdue_deliverables",
          priority: "high",
          reason_code: "past_due_open_work",
          permitted_action_type: "review_overdue_deliverables",
          evidence_handles: ["EVIDENCE_001"],
        }],
        deprioritized_flags: [],
        optional_commentary: null,
      },
      input: scenario.input,
      evidenceMap: scenario.evidenceMap,
      finishReason: "stop",
    }),
    { ok: false, errorCode: "omitted_attention_flag" },
  );

  // Invented flag in deprioritized_flags
  assert.deepEqual(
    validateAiPulseOutput({
      candidate: {
        schema_version: "pulse-output-v1",
        overall_priority: "high",
        findings: [{
          rank: 1,
          finding_type: "overdue_deliverables",
          priority: "high",
          reason_code: "past_due_open_work",
          permitted_action_type: "review_overdue_deliverables",
          evidence_handles: ["EVIDENCE_001"],
        }],
        deprioritized_flags: [
          { flag: "Campaign end date passed", deprioritized_reason_code: "single_low_urgency_item" },
        ],
        optional_commentary: null,
      },
      input: scenario.input,
      evidenceMap: scenario.evidenceMap,
      finishReason: "stop",
    }),
    { ok: false, errorCode: "invented_attention_flag" },
  );

  // Flag represented in both findings and deprioritized_flags
  assert.deepEqual(
    validateAiPulseOutput({
      candidate: {
        schema_version: "pulse-output-v1",
        overall_priority: "high",
        findings: [{
          rank: 1,
          finding_type: "overdue_deliverables",
          priority: "high",
          reason_code: "past_due_open_work",
          permitted_action_type: "review_overdue_deliverables",
          evidence_handles: ["EVIDENCE_001"],
        }],
        deprioritized_flags: [
          { flag: "Overdue deliverables", deprioritized_reason_code: "single_low_urgency_item" },
          { flag: "Missing creator assignments", deprioritized_reason_code: "single_low_urgency_item" },
        ],
        optional_commentary: null,
      },
      input: scenario.input,
      evidenceMap: scenario.evidenceMap,
      finishReason: "stop",
    }),
    { ok: false, errorCode: "duplicate_flag_representation" },
  );

  // Non-null commentary rejected in release 1
  assert.deepEqual(
    validateAiPulseOutput({
      candidate: {
        schema_version: "pulse-output-v1",
        overall_priority: "high",
        findings: [{
          rank: 1,
          finding_type: "overdue_deliverables",
          priority: "high",
          reason_code: "past_due_open_work",
          permitted_action_type: "review_overdue_deliverables",
          evidence_handles: ["EVIDENCE_001"],
        }],
        deprioritized_flags: [
          { flag: "Missing creator assignments", deprioritized_reason_code: "single_low_urgency_item" },
        ],
        optional_commentary: "One deliverable is overdue.",
      },
      input: scenario.input,
      evidenceMap: scenario.evidenceMap,
      finishReason: "stop",
    }),
    { ok: false, errorCode: "commentary_disabled" },
  );

  // Forbidden nested reasoning key
  assert.deepEqual(
    validateAiPulseOutput({
      candidate: {
        schema_version: "pulse-output-v1",
        overall_priority: "high",
        findings: [{
          rank: 1,
          finding_type: "overdue_deliverables",
          priority: "high",
          reason_code: "past_due_open_work",
          permitted_action_type: "review_overdue_deliverables",
          evidence_handles: ["EVIDENCE_001"],
          Reasoning: "hidden",
        }],
        deprioritized_flags: [],
        optional_commentary: null,
      },
      input: scenario.input,
      evidenceMap: scenario.evidenceMap,
      finishReason: "stop",
    }),
    { ok: false, errorCode: "forbidden_reasoning_key" },
  );

  // Non-stop and omitted finishReason cases
  for (const badFinishReason of [undefined, "length", "content_filter", "other"]) {
    assert.deepEqual(
      validateAiPulseOutput({
        candidate: {
          schema_version: "pulse-output-v1",
          overall_priority: "low",
          findings: [{
            rank: 1,
            finding_type: "on_track",
            priority: "low",
            reason_code: "all_tracked_metrics_healthy",
            permitted_action_type: "maintain_current_cadence",
            evidence_handles: ["CAMPAIGN_001"],
          }],
          deprioritized_flags: [],
          optional_commentary: null,
        },
        input: scenario.input,
        evidenceMap: scenario.evidenceMap,
        ...(badFinishReason === undefined ? {} : { finishReason: badFinishReason }),
      }),
      { ok: false, errorCode: "non_stop_finish_reason" },
    );
  }

  // Payload > 16 KB
  assert.deepEqual(
    validateAiPulseOutput({
      candidate: {
        schema_version: "pulse-output-v1",
        overall_priority: "high",
        findings: [],
        deprioritized_flags: [],
        optional_commentary: "a".repeat(17_000),
      },
      input: scenario.input,
      evidenceMap: scenario.evidenceMap,
      finishReason: "stop",
    }),
    { ok: false, errorCode: "payload_too_large" },
  );

  // Invalid on_track when overdue exists
  assert.deepEqual(
    validateAiPulseOutput({
      candidate: {
        schema_version: "pulse-output-v1",
        overall_priority: "low",
        findings: [{
          rank: 1,
          finding_type: "on_track",
          priority: "low",
          reason_code: "all_tracked_metrics_healthy",
          permitted_action_type: "maintain_current_cadence",
          evidence_handles: ["CAMPAIGN_001"],
        }],
        deprioritized_flags: [],
        optional_commentary: null,
      },
      input: scenario.input,
      evidenceMap: scenario.evidenceMap,
      finishReason: "stop",
    }),
    { ok: false, errorCode: "invalid_on_track_combination" },
  );
});

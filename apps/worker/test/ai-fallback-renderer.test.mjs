import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { executeCampaignPulse } from "../src/campaign-pulse.ts";
import { parseCampaignPulseContext } from "../src/context.ts";
import { buildAiPulseContext } from "../src/ai/context-builder.ts";
import { renderDeterministicFallback } from "../src/ai/fallback-renderer.ts";
import { aiPulseOutputSchema } from "../src/ai/schema.ts";
import { validateAiPulseOutput } from "../src/ai/validator.ts";

const dataset = JSON.parse(
  readFileSync(new URL("./fixtures/campaign-pulse-golden.json", import.meta.url), "utf8"),
);

test("deterministic fallback renders all 36 baseline fixtures plus isolated 037 and passes validation", () => {
  assert.equal(dataset.fixtures.length, 37);

  for (const fixture of dataset.fixtures) {
    const context = parseCampaignPulseContext(fixture.context);
    const pulse = executeCampaignPulse(context);
    const built = buildAiPulseContext(context, pulse);
    const first = renderDeterministicFallback(pulse, built);
    const second = renderDeterministicFallback(pulse, built);

    assert.deepEqual(second, first, `${fixture.fixture_id} repeatability`);
    assert.deepEqual(
      aiPulseOutputSchema.parse(first),
      first,
      `${fixture.fixture_id} schema`,
    );

    const validation = validateAiPulseOutput({
      candidate: first,
      input: built.input,
      evidenceMap: built.evidenceMap,
      finishReason: "stop",
    });
    assert.equal(validation.ok, true, `${fixture.fixture_id} validator: ${validation.ok ? "" : validation.errorCode}`);

    assert.equal(first.optional_commentary, null, `${fixture.fixture_id} commentary`);
    assert.equal(
      first.overall_priority,
      fixture.expected.annotation.overall_priority,
      `${fixture.fixture_id} overall priority`,
    );
    assert.deepEqual(
      first.findings.map((finding) => finding.finding_type),
      fixture.expected.annotation.expected_finding_types,
      `${fixture.fixture_id} finding types`,
    );
    assert.equal(first.overall_priority, first.findings[0]?.priority, `${fixture.fixture_id} top priority`);

    for (let index = 0; index < first.findings.length; index += 1) {
      assert.equal(first.findings[index]?.rank, index + 1, `${fixture.fixture_id} sequential rank`);
      for (const handle of first.findings[index]?.evidence_handles ?? []) {
        assert.ok(
          handle === "CAMPAIGN_001" || Object.hasOwn(built.evidenceMap.items, handle),
          `${fixture.fixture_id} evidence handle ${handle}`,
        );
      }
    }

    for (const flag of built.input.attention_flags) {
      const represented = first.findings.some((finding) =>
        (finding.finding_type === "overdue_deliverables" && flag === "Overdue deliverables")
        || (finding.finding_type === "roster_gap" && flag === "Missing creator assignments")
        || (finding.finding_type === "campaign_end_elapsed" && flag === "Campaign end date passed")
        || (finding.finding_type === "near_end_incomplete" && flag === "Incomplete deliverables near campaign end"));
      assert.equal(represented, true, `${fixture.fixture_id} attention flag ${flag}`);
    }
  }
});

test("founder-approved overdue and campaign-end priority thresholds", () => {
  function renderFixture(fixtureId) {
    const fixture = dataset.fixtures.find((item) => item.fixture_id === fixtureId);
    assert.ok(fixture, `${fixtureId} fixture`);
    const context = parseCampaignPulseContext(fixture.context);
    const pulse = executeCampaignPulse(context);
    const built = buildAiPulseContext(context, pulse);
    const output = renderDeterministicFallback(pulse, built);
    const validation = validateAiPulseOutput({
      candidate: output,
      input: built.input,
      evidenceMap: built.evidenceMap,
      finishReason: "stop",
    });
    assert.equal(validation.ok, true, `${fixtureId} validation`);
    return { built, output };
  }

  function assertFindingDetails({ built, output }, findingType, priority, evidenceBucket) {
    const finding = output.findings.find((item) => item.finding_type === findingType);
    assert.ok(finding, `${findingType} finding`);
    assert.equal(finding.priority, priority);

    if (findingType === "overdue_deliverables") {
      assert.equal(finding.reason_code, "past_due_open_work");
      assert.equal(finding.permitted_action_type, "review_overdue_deliverables");
    } else if (findingType === "campaign_end_elapsed") {
      assert.equal(finding.reason_code, "campaign_end_date_passed");
      assert.equal(finding.permitted_action_type, "escalate_campaign_timeline");
    }

    for (const handle of finding.evidence_handles) {
      assert.ok(handle === "CAMPAIGN_001" || Object.hasOwn(built.evidenceMap.items, handle));
      if (handle !== "CAMPAIGN_001") {
        assert.equal(built.evidenceMap.items[handle]?.bucket, evidenceBucket);
      }
    }
  }

  const oneOverdue = renderFixture("PULSE_FIXTURE_022");
  assert.equal(oneOverdue.output.overall_priority, "high");
  assertFindingDetails(oneOverdue, "overdue_deliverables", "high", "overdue");

  const twoOverdue = renderFixture("PULSE_FIXTURE_037");
  assert.equal(twoOverdue.output.overall_priority, "critical");
  assertFindingDetails(twoOverdue, "overdue_deliverables", "critical", "overdue");

  const threeOrMoreOverdue = renderFixture("PULSE_FIXTURE_026");
  assert.equal(threeOrMoreOverdue.output.overall_priority, "critical");
  assertFindingDetails(threeOrMoreOverdue, "overdue_deliverables", "critical", "overdue");

  const campaignEndAlone = renderFixture("PULSE_FIXTURE_012");
  assert.equal(campaignEndAlone.output.overall_priority, "high");
  assertFindingDetails(campaignEndAlone, "campaign_end_elapsed", "high", "open_other");

  const campaignEndWithOverdue = renderFixture("PULSE_FIXTURE_013");
  assert.equal(campaignEndWithOverdue.output.overall_priority, "critical");
  assertFindingDetails(campaignEndWithOverdue, "campaign_end_elapsed", "critical", "open_other");
  assertFindingDetails(campaignEndWithOverdue, "overdue_deliverables", "critical", "overdue");
});

test("fallback handles empty, campaign-ended, near-end, and truncated evidence safely", () => {
  const emptyContext = parseCampaignPulseContext({
    run_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    agency_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    actor_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    campaign_id: "11111111-1111-4111-8111-111111111111",
    request_text: "Pulse.",
    as_of: "2026-03-10T15:00:00.000Z",
    timezone: "UTC",
    campaign: {
      name: "Excluded name",
      status: "production",
      ends_on: null,
      creator_target: 1,
      deliverable_target: 0,
    },
    assignment_statuses: ["confirmed"],
    deliverables: [],
  });
  const emptyBuilt = buildAiPulseContext(emptyContext, executeCampaignPulse(emptyContext));
  const emptyOutput = renderDeterministicFallback(executeCampaignPulse(emptyContext), emptyBuilt);
  assert.deepEqual(emptyOutput.findings.map((finding) => finding.finding_type), ["on_track"]);
  assert.equal(emptyOutput.overall_priority, "low");
  assert.deepEqual(emptyOutput.deprioritized_flags, []);

  const makeItems = (count) => Array.from({ length: count }, (_, index) => ({
    id: `d0000001-0001-4000-8000-${String(index + 1).padStart(12, "0")}`,
    kind: "excluded",
    platform: "excluded",
    due_on: "2026-03-01",
    status: "pending",
  }));
  const truncatedContext = parseCampaignPulseContext({
    run_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    agency_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    actor_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    campaign_id: "11111111-1111-4111-8111-111111111111",
    request_text: "Pulse.",
    as_of: "2026-03-10T15:00:00.000Z",
    timezone: "UTC",
    campaign: {
      name: "Excluded name",
      status: "production",
      ends_on: "2026-03-01",
      creator_target: 0,
      deliverable_target: 55,
    },
    assignment_statuses: [],
    deliverables: makeItems(55),
  });
  const pulse = executeCampaignPulse(truncatedContext);
  const built = buildAiPulseContext(truncatedContext, pulse);
  const output = renderDeterministicFallback(pulse, built);
  assert.equal(output.overall_priority, "critical");
  assert.equal(output.findings[0]?.finding_type, "campaign_end_elapsed");
  assert.equal(output.findings[1]?.finding_type, "overdue_deliverables");
  assert.equal(built.input.evidence_truncated, true);
  assert.equal(output.optional_commentary, null);

  const validation = validateAiPulseOutput({
    candidate: output,
    input: built.input,
    evidenceMap: built.evidenceMap,
    finishReason: "stop",
  });
  assert.equal(validation.ok, true);
});

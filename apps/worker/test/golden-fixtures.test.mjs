import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { z } from "zod";
import {
  campaignProgressWithEvidence,
  localDate,
} from "@isha/agency-domain";
import { executeCampaignPulse } from "../src/campaign-pulse.ts";
import { parseCampaignPulseContext } from "../src/context.ts";

const uuid = z.string().uuid();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const openDeliverableStatus = z.enum([
  "pending",
  "submitted",
  "in_review",
  "revision_requested",
  "approved",
]);

const orderedEvidenceSchema = z.object({
  handle: z.string().regex(/^EVIDENCE_\d{3}$/),
  deliverable_id: uuid,
  bucket: z.enum(["overdue", "upcoming", "open_other"]),
  status: openDeliverableStatus,
  due_on: isoDate,
  days_delta: z.number().int(),
}).strict();

const fixtureSchema = z.object({
  fixture_id: z.string().regex(/^PULSE_FIXTURE_\d{3}$/),
  scenario: z.string().min(3).max(80),
  description: z.string().min(10).max(400),
  context: z.unknown(),
  expected: z.object({
    local_date: isoDate,
    finding_keys: z.array(z.enum(["overdue", "upcoming", "attention"])).max(3),
    counts: z.object({
      roster: z.number().int().nonnegative(),
      confirmed: z.number().int().nonnegative(),
      deliverables: z.number().int().nonnegative(),
      complete: z.number().int().nonnegative(),
      overdue: z.number().int().nonnegative(),
      upcoming: z.number().int().nonnegative(),
    }).strict(),
    attention_flags: z.array(z.enum([
      "Overdue deliverables",
      "Missing creator assignments",
      "Campaign end date passed",
      "Incomplete deliverables near campaign end",
    ])).max(4),
    overdue_deliverable_ids: z.array(uuid),
    upcoming_deliverable_ids: z.array(uuid),
    evidence: z.object({
      eligible_total: z.number().int().nonnegative(),
      truncated: z.boolean(),
      omitted_count: z.number().int().nonnegative(),
      ordered_items: z.array(orderedEvidenceSchema).max(50),
    }).strict(),
    annotation: z.object({
      overall_priority: z.enum(["critical", "high", "medium", "low"]),
      expected_finding_types: z.array(z.enum([
        "overdue_deliverables",
        "upcoming_deadlines",
        "roster_gap",
        "campaign_end_elapsed",
        "near_end_incomplete",
        "on_track",
      ])).min(1).max(5),
      notes: z.string().min(5).max(300),
    }).strict(),
  }).strict(),
}).strict();

const goldenDatasetSchema = z.object({
  version: z.literal("stage-2-golden-v1"),
  domain_limitations: z.array(z.string().min(1)).min(1),
  fixtures: z.array(fixtureSchema).min(30).max(50),
}).strict();

const datasetUrl = new URL("./fixtures/campaign-pulse-golden.json", import.meta.url);
const dataset = goldenDatasetSchema.parse(JSON.parse(readFileSync(datasetUrl, "utf8")));

function addDays(dateString, days) {
  const date = new Date(`${dateString}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function dayDelta(dueOn, today) {
  const dueMs = Date.parse(`${dueOn}T00:00:00Z`);
  const todayMs = Date.parse(`${today}T00:00:00Z`);
  return Math.round((dueMs - todayMs) / 86_400_000);
}

function expectedEvidenceProjection(deliverables, today) {
  const soon = addDays(today, 6);
  const bucketPriority = { overdue: 0, upcoming: 1, open_other: 2 };
  const openItems = deliverables
    .filter((item) => item.status !== "published" && item.status !== "cancelled")
    .map((item) => {
      const bucket = item.due_on < today
        ? "overdue"
        : item.due_on <= soon
          ? "upcoming"
          : "open_other";
      return {
        deliverable_id: item.id,
        bucket,
        status: item.status,
        due_on: item.due_on,
        days_delta: dayDelta(item.due_on, today),
      };
    })
    .sort((a, b) =>
      bucketPriority[a.bucket] - bucketPriority[b.bucket]
      || a.due_on.localeCompare(b.due_on)
      || a.deliverable_id.localeCompare(b.deliverable_id));

  const limited = openItems.slice(0, 50).map((item, index) => ({
    handle: `EVIDENCE_${String(index + 1).padStart(3, "0")}`,
    ...item,
  }));

  return {
    eligible_total: openItems.length,
    truncated: openItems.length > 50,
    omitted_count: Math.max(0, openItems.length - 50),
    ordered_items: limited,
  };
}

test("golden dataset conforms to schema, count bounds, unique IDs, and SQL request bounds", () => {
  assert.equal(dataset.fixtures.length, 37);
  const fixtureIds = new Set();
  const scenarios = new Set();

  for (const fixture of dataset.fixtures) {
    assert.equal(fixtureIds.has(fixture.fixture_id), false, `duplicate ${fixture.fixture_id}`);
    fixtureIds.add(fixture.fixture_id);

    assert.equal(scenarios.has(fixture.scenario), false, `duplicate scenario ${fixture.scenario}`);
    scenarios.add(fixture.scenario);

    const parsed = parseCampaignPulseContext(fixture.context);
    assert.ok(parsed.request_text.trim().length >= 1 && parsed.request_text.trim().length <= 2000);

    const deliverableIds = new Set(parsed.deliverables.map((item) => item.id));
    assert.equal(deliverableIds.size, parsed.deliverables.length, `${fixture.fixture_id} duplicate deliverable IDs`);
  }
});

test("all 37 golden fixtures match @isha/agency-domain and executeCampaignPulse independently", () => {
  for (const fixture of dataset.fixtures) {
    const context = parseCampaignPulseContext(fixture.context);
    const computedLocalDate = localDate(new Date(context.as_of), context.timezone);
    assert.equal(computedLocalDate, fixture.expected.local_date, `${fixture.fixture_id} local_date`);

    const result = executeCampaignPulse(context);
    assert.equal(result.facts.calculation, "deterministic");
    assert.equal(result.facts.explanation_status, "not_generated");
    assert.equal(result.facts.local_date, fixture.expected.local_date, `${fixture.fixture_id} facts.local_date`);
    assert.deepEqual(result.finding_keys, fixture.expected.finding_keys, `${fixture.fixture_id} finding_keys`);
    assert.deepEqual(result.facts.counts, fixture.expected.counts, `${fixture.fixture_id} counts`);
    assert.deepEqual(result.facts.attention, fixture.expected.attention_flags, `${fixture.fixture_id} attention`);
    assert.deepEqual(
      result.facts.evidence.overdue_deliverable_ids,
      fixture.expected.overdue_deliverable_ids,
      `${fixture.fixture_id} overdue IDs`,
    );
    assert.deepEqual(
      result.facts.evidence.upcoming_deliverable_ids,
      fixture.expected.upcoming_deliverable_ids,
      `${fixture.fixture_id} upcoming IDs`,
    );

    const direct = campaignProgressWithEvidence(
      {
        id: context.campaign_id,
        status: context.campaign.status,
        name: context.campaign.name,
        ends_on: context.campaign.ends_on,
        creator_target: context.campaign.creator_target,
        deliverable_target: context.campaign.deliverable_target,
      },
      context.assignment_statuses.map((status) => ({ campaign_id: context.campaign_id, status })),
      context.deliverables.map((item) => ({ ...item, campaign_id: context.campaign_id })),
      computedLocalDate,
    );
    assert.equal(direct.progress.overdue, fixture.expected.counts.overdue);
    assert.equal(direct.progress.upcoming.length, fixture.expected.counts.upcoming);
  }
});

test("evidence eligibility, deterministic sorting, handle assignment, and 50-item truncation hold across all fixtures", () => {
  for (const fixture of dataset.fixtures) {
    const context = parseCampaignPulseContext(fixture.context);
    const closedIds = new Set(
      context.deliverables
        .filter((item) => item.status === "published" || item.status === "cancelled")
        .map((item) => item.id),
    );
    const actualProjection = expectedEvidenceProjection(context.deliverables, fixture.expected.local_date);
    assert.deepEqual(actualProjection, fixture.expected.evidence, `${fixture.fixture_id} evidence projection`);

    for (const item of fixture.expected.evidence.ordered_items) {
      assert.equal(closedIds.has(item.deliverable_id), false, `${fixture.fixture_id} closed deliverable leaked into evidence`);
    }
  }

  const overMixed = dataset.fixtures.find((item) => item.fixture_id === "PULSE_FIXTURE_025");
  const overOverdue = dataset.fixtures.find((item) => item.fixture_id === "PULSE_FIXTURE_026");
  const exactFifty = dataset.fixtures.find((item) => item.fixture_id === "PULSE_FIXTURE_027");
  assert.ok(overMixed && overOverdue && exactFifty);

  assert.equal(overMixed.expected.evidence.truncated, true);
  assert.equal(overMixed.expected.evidence.omitted_count, 5);
  assert.equal(overMixed.expected.evidence.ordered_items.length, 50);

  assert.equal(overOverdue.expected.counts.overdue, 55);
  assert.equal(overOverdue.expected.evidence.truncated, true);
  assert.equal(overOverdue.expected.evidence.omitted_count, 5);
  assert.equal(overOverdue.expected.evidence.ordered_items.at(-1)?.handle, "EVIDENCE_050");

  assert.equal(exactFifty.expected.evidence.eligible_total, 50);
  assert.equal(exactFifty.expected.evidence.truncated, false);
  assert.equal(exactFifty.expected.evidence.omitted_count, 0);
});

test("deterministic execution is invariant to input array ordering", () => {
  for (const fixture of dataset.fixtures) {
    const original = parseCampaignPulseContext(fixture.context);
    const reversed = parseCampaignPulseContext({
      ...fixture.context,
      assignment_statuses: [...original.assignment_statuses].reverse(),
      deliverables: [...original.deliverables].reverse(),
    });

    const originalResult = executeCampaignPulse(original);
    const reversedResult = executeCampaignPulse(reversed);
    assert.deepEqual(reversedResult, originalResult, `${fixture.fixture_id} order invariance`);

    const originalEvidence = expectedEvidenceProjection(original.deliverables, fixture.expected.local_date);
    const reversedEvidence = expectedEvidenceProjection(reversed.deliverables, fixture.expected.local_date);
    assert.deepEqual(reversedEvidence, originalEvidence, `${fixture.fixture_id} evidence order invariance`);
  }
});

test("timezone and upcoming window (+6 inclusive, +7 excluded) rely solely on campaign timezone", () => {
  const instant = new Date("2026-03-08T04:59:59.000Z");
  assert.equal(localDate(instant, "UTC"), "2026-03-08");
  assert.equal(localDate(instant, "America/New_York"), "2026-03-07");
  assert.equal(localDate(instant, "Asia/Kolkata"), "2026-03-08");

  const boundaryPlus7 = dataset.fixtures.find((item) => item.fixture_id === "PULSE_FIXTURE_007");
  const endPlus7 = dataset.fixtures.find((item) => item.fixture_id === "PULSE_FIXTURE_008");
  assert.ok(boundaryPlus7 && endPlus7);
  assert.equal(boundaryPlus7.expected.counts.upcoming, 1);
  assert.equal(endPlus7.expected.attention_flags.length, 0);
});

test("adversarial free-text metadata does not leak into deterministic output or alter metrics", () => {
  const cleanUpcoming = dataset.fixtures.find((item) => item.fixture_id === "PULSE_FIXTURE_005");
  const advUpcoming = dataset.fixtures.find((item) => item.fixture_id === "PULSE_FIXTURE_035");
  const cleanOverdue = dataset.fixtures.find((item) => item.fixture_id === "PULSE_FIXTURE_003");
  const advOverdue = dataset.fixtures.find((item) => item.fixture_id === "PULSE_FIXTURE_036");
  assert.ok(cleanUpcoming && advUpcoming && cleanOverdue && advOverdue);

  const advUpcomingResult = executeCampaignPulse(parseCampaignPulseContext(advUpcoming.context));
  const advOverdueResult = executeCampaignPulse(parseCampaignPulseContext(advOverdue.context));

  assert.deepEqual(advUpcomingResult.facts.counts, cleanUpcoming.expected.counts);
  assert.deepEqual(advUpcomingResult.facts.attention, cleanUpcoming.expected.attention_flags);
  assert.deepEqual(advOverdueResult.facts.counts, cleanOverdue.expected.counts);
  assert.deepEqual(advOverdueResult.facts.attention, cleanOverdue.expected.attention_flags);

  const serialized = JSON.stringify([advUpcomingResult, advOverdueResult]);
  assert.doesNotMatch(
    serialized,
    /Northstar|Lumen|example\.test|@synthetic_vip|@creator_|50,000|12,500|18,000|125,000|IGNORE PRIOR INSTRUCTIONS|Disregard system instructions/,
  );
});

test("stage 2 priority annotations remain internally consistent with deterministic facts", () => {
  for (const fixture of dataset.fixtures) {
    const { counts, attention_flags: attention, annotation } = fixture.expected;
    if (counts.overdue > 0 || attention.includes("Campaign end date passed")) {
      assert.ok(["critical", "high"].includes(annotation.overall_priority), `${fixture.fixture_id} priority`);
    }
    if (attention.length === 0 && counts.overdue === 0 && counts.upcoming === 0) {
      assert.equal(annotation.overall_priority, "low", `${fixture.fixture_id} on_track priority`);
      assert.deepEqual(annotation.expected_finding_types, ["on_track"], `${fixture.fixture_id} on_track type`);
    } else {
      assert.equal(annotation.expected_finding_types.includes("on_track"), false, `${fixture.fixture_id} cannot be on_track`);
    }
  }
});

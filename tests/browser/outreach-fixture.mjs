import { randomUUID } from "node:crypto";

const tables = [
  "outreach_conversations",
  "outreach_sequences",
  "outreach_sequence_steps",
  "outreach_messages",
  "outreach_approval_history",
];
const resourceNames = new Set([...tables, "outreach_follow_up_queue"]);

function failure(status, code, message) {
  return { status, data: { code, message } };
}

function filtered(url, rows) {
  const filters = new Set(["select", "order", "offset", "limit"]);
  return rows.filter((row) => [...url.searchParams].every(([key, predicate]) => {
    if (filters.has(key)) return true;
    const split = predicate.indexOf(".");
    const operator = predicate.slice(0, split);
    const value = predicate.slice(split + 1);
    if (operator === "eq") return String(row[key]) === value;
    if (operator === "neq") return String(row[key]) !== value;
    if (operator === "in") return value.replace(/^\(|\)$/g, "").split(",").map((part) => part.replace(/^"|"$/g, "")).includes(String(row[key]));
    return false;
  }));
}

function project(row, select) {
  if (!select || select === "*") return row;
  return Object.fromEntries(select.split(",").map((field) => [field, row[field] ?? null]));
}

export async function outreachFixture({ request, url, account, viewer, visibleAgencies, body, send, response, records }) {
  const name = url.pathname.replace("/rest/v1/", "");
  const isRpc = name.startsWith("rpc/");
  if (!resourceNames.has(name) && ![
    "rpc/create_outreach_draft", "rpc/edit_outreach_draft", "rpc/request_outreach_approval",
    "rpc/decide_outreach_message", "rpc/create_outreach_sequence", "rpc/create_due_outreach_follow_up",
    "rpc/manage_outreach_sequence", "rpc/simulate_outreach_send", "rpc/record_simulated_outreach_reply",
  ].includes(name)) return false;

  const isViewer = account === viewer;
  const visible = (agencyId) => visibleAgencies.some((agency) => agency.id === agencyId);
  const authorized = (agencyId) => !isViewer && visible(agencyId);
  const now = () => new Date().toISOString();
  const all = (table) => records[table];
  const conversation = (agencyId, id) => all("outreach_conversations").find((item) => item.agency_id === agencyId && item.id === id);
  const sequence = (agencyId, id) => all("outreach_sequences").find((item) => item.agency_id === agencyId && item.id === id);
  const message = (agencyId, id) => all("outreach_messages").find((item) => item.agency_id === agencyId && item.id === id);
  const activeAssignment = (agencyId, campaignId, creatorId) => records.campaign_creators.some((item) =>
    item.agency_id === agencyId && item.campaign_id === campaignId && item.creator_id === creatorId
      && !["declined", "archived"].includes(item.status));
  const getConversation = (agencyId, campaignId, creatorId, actor) => {
    const existing = all("outreach_conversations").find((item) =>
      item.agency_id === agencyId && item.campaign_id === campaignId && item.creator_id === creatorId);
    if (existing) return existing;
    const created = {
      id: randomUUID(), agency_id: agencyId, campaign_id: campaignId, creator_id: creatorId,
      status: "open", created_by: actor.id, created_at: now(), updated_at: now(),
    };
    all("outreach_conversations").push(created);
    log(created, "conversation", created.id, "conversation_created", null, "open");
    return created;
  };
  const log = (context, entityType, entityId, action, previousState, state) => {
    records.operational_activity.push({
      id: randomUUID(), agency_id: context.agency_id, campaign_id: context.campaign_id ?? null,
      entity_type: entityType, entity_id: entityId, actor_id: account.id, action,
      previous_state: previousState ?? null, state: state ?? null, created_at: now(),
    });
  };
  const newMessage = ({ agencyId, thread, actor, direction, state, subject = "", text, sequenceId = null, stepId = null }) => {
    const created = {
      id: randomUUID(), agency_id: agencyId, conversation_id: thread.id, sequence_id: sequenceId,
      sequence_step_id: stepId, direction, state, subject, body: text, created_by: actor.id,
      updated_by: actor.id, sent_at: null, created_at: now(), updated_at: now(), version: 1,
    };
    all("outreach_messages").push(created);
    thread.updated_at = now();
    return created;
  };
  const contextForMessage = (item) => conversation(item.agency_id, item.conversation_id);
  const candidatesValid = (agencyId, campaignId, creatorId) => {
    const campaign = records.campaigns.find((item) => item.agency_id === agencyId && item.id === campaignId && !["completed", "archived"].includes(item.status));
    const creator = records.creators.find((item) => item.agency_id === agencyId && item.id === creatorId && item.status !== "archived");
    return Boolean(campaign && creator && activeAssignment(agencyId, campaignId, creatorId));
  };

  let result;
  if (!isRpc) {
    let rows;
    if (name === "outreach_follow_up_queue") {
      rows = all("outreach_sequences").flatMap((entry) => {
        if (entry.status !== "active" || entry.current_step <= 1) return [];
        const step = all("outreach_sequence_steps").find((item) =>
          item.agency_id === entry.agency_id && item.sequence_id === entry.id && item.ordinal === entry.current_step);
        const previous = all("outreach_sequence_steps").find((item) =>
          item.agency_id === entry.agency_id && item.sequence_id === entry.id && item.ordinal === entry.current_step - 1);
        const sent = previous && all("outreach_messages").find((item) =>
          item.agency_id === entry.agency_id && item.sequence_id === entry.id
            && item.sequence_step_id === previous.id && item.state === "simulated_sent");
        const thread = conversation(entry.agency_id, entry.conversation_id);
        if (!step || !sent || !thread) return [];
        const dueAt = new Date(Date.parse(sent.sent_at) + step.after_days * 86_400_000).toISOString();
        return [{
          agency_id: entry.agency_id, sequence_id: entry.id, conversation_id: thread.id,
          campaign_id: thread.campaign_id, creator_id: thread.creator_id, sequence_step_id: step.id,
          subject: step.subject, due_at: dueAt, timing: Date.parse(dueAt) <= Date.now() ? "due" : "upcoming",
        }];
      });
    } else {
      rows = all(name);
    }
    const selected = filtered(url, rows).filter((row) => visible(row.agency_id));
    const order = url.searchParams.get("order")?.split(",") ?? [];
    selected.sort((left, right) => {
      for (const rule of order) {
        const [key, direction] = rule.split(".");
        const comparison = String(left[key] ?? "").localeCompare(String(right[key] ?? ""));
        if (comparison) return direction === "desc" ? -comparison : comparison;
      }
      return 0;
    });
    const offset = Number(url.searchParams.get("offset") ?? 0);
    const limit = Number(url.searchParams.get("limit") ?? selected.length);
    if (request.headers.prefer?.includes("count=exact")) {
      response.setHeader("Content-Range", selected.length ? "0-" + (selected.length - 1) + "/" + selected.length : "*/0");
    }
    result = selected.slice(offset, offset + limit).map((row) => project(row, url.searchParams.get("select")));
    const objectExpected = request.headers.accept?.includes("application/vnd.pgrst.object+json");
    if (request.method !== "GET" && request.method !== "HEAD") {
      send(403, { code: "42501", message: "Outreach mutations require the authorized workflow RPC." });
      return true;
    }
    if (objectExpected && !result.length) send(406, { code: "PGRST116", message: "No row" });
    else if (objectExpected) send(200, result[0]);
    else send(200, result);
    return true;
  }

  const input = await body(request);
  if (!authorized(input.p_agency_id)) {
    result = failure(403, "42501", "Outreach write not permitted.");
  } else {
    const agencyId = input.p_agency_id;
    const actor = account;
    const record = (item) => {
      const thread = contextForMessage(item);
      log(thread, "message", item.id, "draft_created", null, "draft");
    };
    switch (name) {
      case "rpc/create_outreach_draft": {
        if (!candidatesValid(agencyId, input.p_campaign_id, input.p_creator_id)) {
          result = failure(409, "23503", "Creator or campaign context unavailable.");
          break;
        }
        const thread = getConversation(agencyId, input.p_campaign_id, input.p_creator_id, actor);
        const created = newMessage({ agencyId, thread, actor, direction: "outbound", state: "draft",
          subject: input.p_subject, text: input.p_body });
        record(created);
        result = created.id;
        break;
      }
      case "rpc/edit_outreach_draft": {
        const item = message(agencyId, input.p_message_id);
        if (!item || item.direction !== "outbound") result = failure(409, "23503", "Draft unavailable.");
        else if (item.version !== input.p_expected_version) result = failure(409, "40001", "Draft changed.");
        else if (!["draft", "pending_approval", "rejected"].includes(item.state)) result = failure(400, "23514", "Draft not editable.");
        else {
          const previous = item.state;
          item.subject = input.p_subject.trim();
          item.body = input.p_body.trim();
          item.state = "draft";
          item.version += 1;
          item.updated_at = now();
          item.updated_by = actor.id;
          contextForMessage(item).updated_at = now();
          log(contextForMessage(item), "message", item.id, "draft_edited", previous, "draft");
          if (previous === "rejected" && item.sequence_id) {
            const seq = sequence(agencyId, item.sequence_id);
            if (seq?.status === "paused" && seq.stop_reason === "message_rejected") {
              const status = seq.current_step === 1 ? "draft" : "paused";
              seq.status = status;
              seq.stop_reason = null;
              seq.updated_at = now();
              log(contextForMessage(item), "sequence", seq.id, "sequence_reopened", "paused", status);
            }
          }
          result = item.id;
        }
        break;
      }
      case "rpc/request_outreach_approval": {
        const item = message(agencyId, input.p_message_id);
        if (!item || item.direction !== "outbound") result = failure(409, "23503", "Draft unavailable.");
        else if (item.version !== input.p_expected_version) result = failure(409, "40001", "Draft changed.");
        else if (item.state !== "draft") result = failure(400, "23514", "Draft not available.");
        else {
          item.state = "pending_approval";
          item.version += 1;
          item.updated_at = now();
          item.updated_by = actor.id;
          log(contextForMessage(item), "message", item.id, "approval_requested", "draft", "pending_approval");
          result = item.id;
        }
        break;
      }
      case "rpc/decide_outreach_message": {
        const item = message(agencyId, input.p_message_id);
        if (!item || item.direction !== "outbound") result = failure(409, "23503", "Message unavailable.");
        else if (item.version !== input.p_expected_version) result = failure(409, "40001", "Message changed.");
        else if (item.state !== "pending_approval") result = failure(400, "23514", "Message is not pending.");
        else if (input.p_decision === "rejected" && !input.p_reason?.trim()) result = failure(400, "22023", "Rejection reason required.");
        else {
          records.outreach_approval_history.push({
            id: randomUUID(), agency_id: agencyId, message_id: item.id, decision: input.p_decision,
            reason: input.p_reason || null, payload_snapshot: { subject: item.subject, body: item.body, version: item.version },
            message_version: item.version, actor_id: actor.id, decided_at: now(),
          });
          item.state = input.p_decision;
          item.version += 1;
          item.updated_at = now();
          item.updated_by = actor.id;
          const thread = contextForMessage(item);
          log(thread, "message", item.id, input.p_decision === "approved" ? "message_approved" : "message_rejected",
            "pending_approval", input.p_decision);
          if (input.p_decision === "rejected" && item.sequence_id) {
            const seq = sequence(agencyId, item.sequence_id);
            if (seq && ["draft", "active"].includes(seq.status)) {
              seq.status = "paused";
              seq.stop_reason = "message_rejected";
              seq.updated_at = now();
              log(thread, "sequence", seq.id, "sequence_paused", null, "paused");
            }
          }
          result = item.id;
        }
        break;
      }
      case "rpc/create_outreach_sequence": {
        if (!candidatesValid(agencyId, input.p_campaign_id, input.p_creator_id)) {
          result = failure(409, "23503", "Creator or campaign context unavailable.");
          break;
        }
        const thread = getConversation(agencyId, input.p_campaign_id, input.p_creator_id, actor);
        if (all("outreach_sequences").some((seq) => seq.agency_id === agencyId && seq.conversation_id === thread.id
          && ["draft", "active", "paused"].includes(seq.status))) {
          result = failure(409, "23505", "An unfinished sequence already exists.");
          break;
        }
        const created = { id: randomUUID(), agency_id: agencyId, conversation_id: thread.id, status: "draft",
          current_step: 1, stop_reason: null, created_by: actor.id, created_at: now(), updated_at: now() };
        all("outreach_sequences").push(created);
        let initial;
        input.p_steps.forEach((step, index) => {
          const stepRow = { id: randomUUID(), agency_id: agencyId, sequence_id: created.id, ordinal: index + 1,
            after_days: step.after_days, subject: step.subject, body: step.body, created_at: now() };
          all("outreach_sequence_steps").push(stepRow);
          if (index === 0) initial = newMessage({ agencyId, thread, actor, direction: "outbound",
            state: "draft", subject: step.subject, text: step.body, sequenceId: created.id, stepId: stepRow.id });
        });
        log(thread, "sequence", created.id, "sequence_created", null, "draft");
        record(initial);
        result = created.id;
        break;
      }
      case "rpc/create_due_outreach_follow_up": {
        const seq = sequence(agencyId, input.p_sequence_id);
        if (!seq) { result = failure(409, "23503", "Sequence unavailable."); break; }
        if (seq.status !== "active") { result = failure(400, "23514", "Sequence is not active."); break; }
        const step = all("outreach_sequence_steps").find((item) => item.agency_id === agencyId
          && item.sequence_id === seq.id && item.ordinal === seq.current_step);
        const prior = all("outreach_sequence_steps").find((item) => item.agency_id === agencyId
          && item.sequence_id === seq.id && item.ordinal === seq.current_step - 1);
        const sent = prior && all("outreach_messages").find((item) => item.agency_id === agencyId
          && item.sequence_id === seq.id && item.sequence_step_id === prior.id && item.state === "simulated_sent");
        if (!step || !sent) { result = failure(400, "23514", "No due follow-up."); break; }
        const existing = all("outreach_messages").find((item) => item.agency_id === agencyId
          && item.sequence_id === seq.id && item.sequence_step_id === step.id);
        if (existing) { result = existing.id; break; }
        const due = Date.parse(sent.sent_at) + step.after_days * 86_400_000;
        if (due > Date.now()) { result = failure(400, "23514", "The follow-up is not due yet."); break; }
        const thread = conversation(agencyId, seq.conversation_id);
        const created = newMessage({ agencyId, thread, actor, direction: "outbound", state: "draft",
          subject: step.subject, text: step.body, sequenceId: seq.id, stepId: step.id });
        log(thread, "message", created.id, "follow_up_created", null, "draft");
        result = created.id;
        break;
      }
      case "rpc/manage_outreach_sequence": {
        const seq = sequence(agencyId, input.p_sequence_id);
        if (!seq) { result = failure(409, "23503", "Sequence unavailable."); break; }
        const transitions = { pause: ["active", "paused"], resume: ["paused", "active"], cancel: [["draft", "active", "paused"], "cancelled"] };
        const transition = transitions[input.p_action];
        const allowed = Array.isArray(transition[0]) ? transition[0] : [transition[0]];
        if (!allowed.includes(seq.status) || (input.p_action === "resume" && seq.stop_reason)) {
          result = failure(400, "23514", "Sequence cannot transition.");
          break;
        }
        const previous = seq.status;
        seq.status = transition[1];
        seq.stop_reason = null;
        seq.updated_at = now();
        const thread = conversation(agencyId, seq.conversation_id);
        const action = input.p_action === "cancel" ? "sequence_cancelled" : input.p_action === "pause" ? "sequence_paused" : "sequence_resumed";
        log(thread, "sequence", seq.id, action, previous, seq.status);
        if (input.p_action === "cancel") {
          for (const item of all("outreach_messages").filter((row) => row.sequence_id === seq.id
            && ["draft", "pending_approval", "approved"].includes(row.state))) {
            const step = all("outreach_sequence_steps").find((row) => row.id === item.sequence_step_id);
            item.state = "cancelled";
            item.version += 1;
            item.updated_at = now();
            item.updated_by = actor.id;
            log(thread, "message", item.id, step.ordinal === 1 ? "draft_cancelled" : "follow_up_cancelled", null, "cancelled");
          }
          if (all("outreach_sequence_steps").some((step) => step.sequence_id === seq.id
            && step.ordinal >= seq.current_step && (seq.current_step > 1 || step.ordinal > 1))) {
            log(thread, "sequence", seq.id, "follow_up_cancelled", previous, seq.status);
          }
        }
        result = seq.id;
        break;
      }
      case "rpc/simulate_outreach_send": {
        const item = message(agencyId, input.p_message_id);
        if (!item || item.direction !== "outbound") { result = failure(409, "23503", "Message unavailable."); break; }
        if (item.version !== input.p_expected_version) { result = failure(409, "40001", "Message changed."); break; }
        if (item.state !== "approved") { result = failure(400, "23514", "Only approved messages may be simulated."); break; }
        const thread = contextForMessage(item);
        let sequenceRow;
        if (item.sequence_id) {
          sequenceRow = sequence(agencyId, item.sequence_id);
          const step = all("outreach_sequence_steps").find((row) => row.id === item.sequence_step_id);
          const count = all("outreach_sequence_steps").filter((row) => row.sequence_id === item.sequence_id).length;
          if (step.ordinal === 1 && (sequenceRow.status !== "draft" || sequenceRow.current_step !== 1)) {
            result = failure(400, "23514", "Initial sequence message unavailable.");
            break;
          }
          if (step.ordinal > 1) {
            const prior = all("outreach_sequence_steps").find((row) => row.sequence_id === item.sequence_id && row.ordinal === step.ordinal - 1);
            const sent = all("outreach_messages").find((row) => row.sequence_id === item.sequence_id && row.sequence_step_id === prior.id);
            if (sequenceRow.status !== "active" || sequenceRow.current_step !== step.ordinal
              || !sent?.sent_at || Date.parse(sent.sent_at) + step.after_days * 86_400_000 > Date.now()) {
              result = failure(400, "23514", "Sequence step is not due.");
              break;
            }
          }
          const previous = sequenceRow.status;
          sequenceRow.current_step = step.ordinal + 1;
          sequenceRow.status = step.ordinal === count ? "completed" : "active";
          sequenceRow.stop_reason = null;
          sequenceRow.updated_at = now();
          if (step.ordinal === 1 && count > 1) log(thread, "sequence", sequenceRow.id, "sequence_started", previous, "active");
          if (step.ordinal === count) log(thread, "sequence", sequenceRow.id, "sequence_completed", previous, "completed");
        }
        item.state = "simulated_sent";
        item.sent_at = item.sequence_id && sequenceRow.current_step === 2
          ? new Date(Date.now() - 2 * 86_400_000).toISOString()
          : now();
        item.version += 1;
        item.updated_at = now();
        item.updated_by = actor.id;
        thread.status = "awaiting_response";
        thread.updated_at = now();
        const creator = records.creators.find((row) => row.agency_id === agencyId && row.id === thread.creator_id);
        if (creator && ["discovered", "shortlisted"].includes(creator.status)) {
          const previous = creator.status;
          creator.status = "contacted";
          creator.version += 1;
          creator.updated_at = now();
          log(thread, "creator", creator.id, "stage_changed", previous, creator.status);
        }
        log(thread, "message", item.id, "simulated_sent", "approved", "simulated_sent");
        result = item.id;
        break;
      }
      case "rpc/record_simulated_outreach_reply": {
        const thread = conversation(agencyId, input.p_conversation_id);
        if (!thread) { result = failure(409, "23503", "Conversation unavailable."); break; }
        if (!all("outreach_messages").some((item) => item.agency_id === agencyId
          && item.conversation_id === thread.id && item.direction === "outbound" && item.state === "simulated_sent")) {
          result = failure(400, "23514", "No simulated send exists.");
          break;
        }
        const created = newMessage({ agencyId, thread, actor, direction: "inbound", state: "received", text: input.p_body });
        thread.status = "responded";
        const creator = records.creators.find((row) => row.agency_id === agencyId && row.id === thread.creator_id);
        if (creator?.status === "contacted") {
          creator.status = "responded";
          creator.version += 1;
          creator.updated_at = now();
          log(thread, "creator", creator.id, "stage_changed", "contacted", "responded");
        }
        for (const seq of all("outreach_sequences").filter((item) => item.agency_id === agencyId
          && item.conversation_id === thread.id && ["active", "paused"].includes(item.status))) {
          for (const pending of all("outreach_messages").filter((item) => item.sequence_id === seq.id
            && ["draft", "pending_approval", "approved"].includes(item.state))) {
            const step = all("outreach_sequence_steps").find((item) => item.id === pending.sequence_step_id);
            if (!step || step.ordinal < seq.current_step) continue;
            pending.state = "cancelled";
            pending.version += 1;
            pending.updated_at = now();
            pending.updated_by = actor.id;
            log(thread, "message", pending.id, "follow_up_cancelled", null, "cancelled");
          }
          seq.status = "stopped";
          seq.stop_reason = "creator_reply";
          seq.updated_at = now();
          log(thread, "sequence", seq.id, "sequence_stopped", null, "stopped");
        }
        log(thread, "message", created.id, "simulated_reply_received", null, "received");
        result = created.id;
        break;
      }
    }
  }

  if (result?.status) send(result.status, result.data);
  else send(200, result);
  return true;
}

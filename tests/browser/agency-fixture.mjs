import { randomUUID } from "node:crypto";
import { outreachFixture } from "./outreach-fixture.mjs";

const financeTables = new Set(["campaign_budgets", "creator_rates", "assignment_terms"]);
const tables = Object.fromEntries([
  "clients", "campaigns", "creators", "creator_handles", "campaign_creators", "deliverables",
  "deliverable_history", "operational_activity", ...financeTables,
  "outreach_conversations", "outreach_sequences", "outreach_sequence_steps", "outreach_messages", "outreach_approval_history",
].map((table) => [table, []]));
tables.outreach_follow_up_queue = [];

const cedar = "22222222-2222-4222-8222-222222222222";
const cedarClient = "043e70ca-fb38-426e-aed9-eed0e3c65ea0";
tables.clients.push({ id: cedarClient, agency_id: cedar, name: "Cedar private client", status: "active" });
tables.campaigns.push({ id: "753ecbe5-48a9-4050-9131-f383e5464e94", agency_id: cedar, client_id: cedarClient,
  name: "Cedar private campaign", status: "draft", creator_target: 0, deliverable_target: 0 });

const filters = new Set(["select", "order", "offset", "limit"]);
const tableEntity = {
  clients: "client", campaigns: "campaign", creators: "creator", creator_handles: "creator",
  campaign_creators: "assignment", deliverables: "deliverable", deliverable_history: "deliverable",
};
const defaults = { clients: "active", campaigns: "draft", creators: "discovered", campaign_creators: "shortlisted", deliverables: "pending" };
const reject = (status, code, details) => ({ status, data: { code, details, message: "Fixture rejected the operation" } });

function activity(table, record, account, previous) {
  if (financeTables.has(table)) return;
  const changed = previous && previous.status !== record.status;
  const action = record.stage ?? (changed ? (record.status === "archived" ? "archived" : "stage_changed") : previous ? "updated" : "created");
  tables.operational_activity.push({
    id: randomUUID(), agency_id: record.agency_id, campaign_id: table === "campaigns" ? record.id : record.campaign_id ?? null,
    action, entity_type: tableEntity[table], entity_id: record.deliverable_id ?? record.id,
    actor_id: account.id, previous_state: previous?.status ?? null, state: record.stage ?? record.status ?? null,
    created_at: new Date().toISOString(),
  });
}

function project(record, select) {
  if (!select || select === "*") return record;
  return Object.fromEntries(select.split(",").map((field) => [field, record[field] ?? null]));
}

export async function agencyFixture({ request, url, account, viewer, visibleAgencies, body, send, response }) {
  if (await outreachFixture({ request, url, account, viewer, visibleAgencies, body, send, response, records: tables })) return true;
  const name = url.pathname.replace("/rest/v1/", "");
  if (!Object.hasOwn(tables, name) && !["rpc/create_creator_profile", "rpc/operational_assignees"].includes(name)) return false;
  const isViewer = account === viewer;
  const visible = (id) => visibleAgencies.some((agency) => agency.id === id);
  const isFinance = financeTables.has(name);
  const method = request.method;
  const input = method === "POST" || method === "PATCH" ? await body(request) : {};
  let result;
  const readRows = (table) => tables[table].filter((row) => visible(row.agency_id));
  const allowed = (row) => visible(row.agency_id) && !(isFinance && isViewer);
  const objectExpected = request.headers.accept?.includes("application/vnd.pgrst.object+json");
  const matches = (entry) => [...url.searchParams].every(([key, predicate]) => {
    if (filters.has(key)) return true;
    const split = predicate.indexOf(".");
    const op = predicate.slice(0, split);
    const value = predicate.slice(split + 1);
    if (op === "eq") return String(entry[key]) === value;
    if (op === "neq") return String(entry[key]) !== value;
    return false;
  });
  const found = (table, agency, id) => tables[table].find((item) => item.id === id && item.agency_id === agency);
  const sameHandle = (item, next) => item.agency_id === next.agency_id && item.id !== next.id &&
    item.platform_key === next.platform_key && item.handle_key === next.handle_key;
  const normalizedHandle = (next) => ({ ...next, platform_key: next.platform.trim().toLowerCase(), handle_key: next.handle.trim().replace(/^@+/, "").toLowerCase() });
  const now = new Date().toISOString();

  if (name === "rpc/operational_assignees") {
    result = visible(input.p_agency_id) ? [{ user_id: "d09959c0-42fd-4a94-bde3-9de94b3e530d", role: "owner" }] : [];
  } else if (name === "rpc/create_creator_profile") {
    if (isViewer || !visible(input.p_agency_id)) result = reject(403, "42501");
    else {
      const creator = { ...input.p_profile, agency_id: input.p_agency_id, name: input.p_name,
        id: randomUUID(), version: 1, status: "discovered", created_at: now, updated_at: now };
      const handle = normalizedHandle({ agency_id: creator.agency_id, creator_id: creator.id,
        id: randomUUID(), platform: input.p_platform, handle: input.p_handle, created_at: now });
      if (tables.creator_handles.some((item) => sameHandle(item, handle))) result = reject(409, "23505");
      else {
        tables.creators.push(creator);
        tables.creator_handles.push(handle);
        activity("creators", creator, account);
        result = creator.id;
      }
    }
  } else if (method === "GET" || method === "HEAD") {
    const selected = tables[name].filter((row) => allowed(row) && matches(row));
    const offset = Number(url.searchParams.get("offset") ?? 0);
    const limit = Number(url.searchParams.get("limit") ?? selected.length);
    const order = url.searchParams.get("order")?.split(",") ?? [];
    if (order.length) selected.sort((a, b) => {
      for (const rule of order) {
        const [key, direction] = rule.split(".");
        const comparison = String(a[key] ?? "").localeCompare(String(b[key] ?? ""));
        if (comparison) return direction === "desc" ? -comparison : comparison;
      }
      return 0;
    });
    if (request.headers.prefer?.includes("count=exact")) {
      response.setHeader("Content-Range", selected.length ? "0-" + (selected.length - 1) + "/" + selected.length : "*/0");
    }
    result = selected.slice(offset, offset + limit).map((row) => project(row, url.searchParams.get("select")));
  } else if (isViewer || name === "operational_activity") {
    result = reject(403, "42501");
  } else if (method === "POST") {
    let record = { id: randomUUID(), version: 1, created_at: now, updated_at: now,
      ...(defaults[name] ? { status: defaults[name] } : {}), ...input };
    if (!allowed(record)) result = reject(403, "42501");
    else if (name === "campaigns" && !found("clients", record.agency_id, record.client_id)) result = reject(409, "23503");
    else if (name === "campaign_creators" && (!found("creators", record.agency_id, record.creator_id) || !found("campaigns", record.agency_id, record.campaign_id))) result = reject(409, "23503");
    else if (name === "campaign_creators" && readRows(name).some((row) => row.agency_id === record.agency_id && row.campaign_id === record.campaign_id && row.creator_id === record.creator_id)) result = reject(409, "23505");
    else if (name === "deliverables" && found("campaign_creators", record.agency_id, record.assignment_id)?.campaign_id !== record.campaign_id) result = reject(409, "23503");
    else if (name === "deliverables" && found("campaigns", record.agency_id, record.campaign_id)?.status === "completed") {
      result = reject(400, "23514", "campaign_deliverables_closed");
    }
    else if (name === "deliverable_history") {
      const target = found("deliverables", record.agency_id, record.deliverable_id);
      if (!target || target.campaign_id !== record.campaign_id) result = reject(409, "23503");
      else if (target.version !== record.expected_version) result = reject(409, "40001");
      else {
        target.status = record.stage;
        target.revision = (target.revision ?? 0) + Number(record.stage === "submitted");
        target.version++;
        record = { ...record, revision: target.revision, actor_id: account.id, recorded_at: now };
      }
    }
    if (name === "creator_handles") {
      record = normalizedHandle(record);
      if (tables.creator_handles.some((item) => sameHandle(item, record))) result = reject(409, "23505");
    }
    if (!result) {
      tables[name].push(record);
      activity(name, record, account);
      result = [project(record, url.searchParams.get("select"))];
    }
  } else if (method === "PATCH") {
    result = [];
    for (let index = 0; index < tables[name].length; index++) {
      const record = tables[name][index];
      if (!allowed(record) || !matches(record)) continue;
      if (name === "campaigns" && ["completed", "archived"].includes(input.status) && input.status !== record.status
        && tables.deliverables.some((item) => item.agency_id === record.agency_id && item.campaign_id === record.id
          && !["published", "cancelled"].includes(item.status))) {
        result = reject(400, "23514", "campaign_open_deliverables");
        break;
      }
      let next = { ...record, ...input, version: record.version + 1, updated_at: now };
      if (name === "creator_handles") {
        next = normalizedHandle(next);
        if (tables.creator_handles.some((item) => sameHandle(item, next))) { result = reject(409, "23505"); break; }
      }
      tables[name][index] = next;
      activity(name, next, account, record);
      result.push(project(next, url.searchParams.get("select")));
    }
  } else {
    result = reject(405, "42501");
  }
  if (result?.status) send(result.status, result.data);
  else if (objectExpected && Array.isArray(result)) {
    const row = result[0];
    send(row ? 200 : 406, row ?? { code: "PGRST116", message: "No row" });
  } else send(200, result);
  return true;
}

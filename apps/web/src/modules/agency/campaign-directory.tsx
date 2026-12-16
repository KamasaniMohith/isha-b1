import Link from "next/link";
import { StatusChip } from "@/modules/operations/status-chip";
import { campaignStages, clientStatuses, label } from "./model";
import type { Campaign, Client } from "./model";
import { AgencyFrame, AgencyHeading, Assignee, DetailLink, Field, Operation, Panel, SafeUrl, StatusSelect, TextArea } from "./ui";
import { getClient, getOperationsScope, listAssignees, listCampaigns, listClients } from "./queries";
import type { Assignees } from "./queries";

type Search = Record<string, string | string[] | undefined>;
function param(value: Search[string]) { return typeof value === "string" ? value : ""; }

export async function CampaignDirectory({ agencyId, search }: { agencyId: string; search: Search }) {
  const [{ canWrite }, all, clients] = await Promise.all([getOperationsScope(agencyId), listCampaigns(agencyId), listClients(agencyId)]);
  const root = "/workspaces/" + agencyId + "/campaigns";
  const keyword = param(search.q).trim().toLowerCase();
  const stage = param(search.stage);
  const client = param(search.client);
  const board = search.view === "board";
  const clientNames = new Map(clients.map((item) => [item.id, item.name]));
  const rows = all.filter((item) => (stage === "all" || (stage ? item.status === stage : item.status !== "archived"))
    && (!client || item.client_id === client)
    && (!keyword || (item.name + " " + clientNames.get(item.client_id)).toLowerCase().includes(keyword)));
  return <AgencyFrame agencyId={agencyId} module="campaigns">
    <AgencyHeading title="Campaigns">
      <DetailLink href={root + "/clients"}>Clients</DetailLink>
      {canWrite && <Link href={root + "/new"} className="button primary">New campaign</Link>}
    </AgencyHeading>
    <form className="agency-filters">
      <Field label="Search campaigns" name="q" type="search" value={param(search.q)} />
      <label>Stage<select name="stage" defaultValue={stage}><option value="">Current campaigns</option><option value="all">All stages</option>
        {campaignStages.map((value) => <option key={value} value={value}>{label(value)}</option>)}</select></label>
      <label>Client<select name="client" defaultValue={client}><option value="">All clients</option>
        {clients.map((value) => <option key={value.id} value={value.id}>{value.name}</option>)}</select></label>
      <label>View<select name="view" defaultValue={board ? "board" : "table"}><option value="table">Table</option><option value="board">Board</option></select></label>
      <button className="button" type="submit">Apply filters</button>
    </form>
    {!rows.length ? <Panel title="Directory"><p className="muted">No campaigns match these filters.</p></Panel> : board ? (
      <div className="agency-board">{campaignStages.map((value) => {
        const column = rows.filter((row) => row.status === value);
        if (value === "archived" && !column.length) return null;
        return <Panel key={value} title={label(value) + " · " + column.length}>
          {column.map((item) => <Link className="agency-board-card" key={item.id} href={root + "/" + item.id}>
            <strong>{item.name}</strong><span className="muted">{clientNames.get(item.client_id)}</span>
          </Link>)}
        </Panel>;
      })}</div>
    ) : (
      <Panel title="Directory"><div className="table-scroll"><table>
        <thead><tr><th>Campaign</th><th>Client</th><th>Stage</th><th>Starts</th><th>Ends</th><th>Creator target</th></tr></thead>
        <tbody>{rows.map((item) => <tr key={item.id}>
          <td><Link href={root + "/" + item.id}>{item.name}</Link></td><td>{clientNames.get(item.client_id)}</td>
          <td><StatusChip>{label(item.status)}</StatusChip></td><td>{item.starts_on ?? "—"}</td><td>{item.ends_on ?? "—"}</td><td>{item.creator_target}</td>
        </tr>)}</tbody>
      </table></div></Panel>
    )}
  </AgencyFrame>;
}

export function CampaignForm({ agencyId, clients, assignees, actor, campaign, initialClient }: {
  agencyId: string; clients: Client[]; assignees: Assignees; actor: string; campaign?: Campaign; initialClient?: string;
}) {
  const choices = clients.filter((item) => item.status !== "archived" || item.id === campaign?.client_id);
  return <Operation agencyId={agencyId} scope={{ operation: "campaign", id: campaign?.id, version: campaign?.version }} submit={campaign ? "Save campaign" : "Create campaign"}>
    <Field label="Campaign name" name="name" value={campaign?.name} maxLength={120} required />
    <label>Client<select name="client_id" defaultValue={campaign?.client_id ?? initialClient ?? ""} required>
      <option value="">Select a client</option>{choices.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select></label>
    <Assignee title="Campaign manager" name="manager_id" selected={campaign?.manager_id} options={assignees} actor={actor} />
    <Field label="Start date" name="starts_on" type="date" value={campaign?.starts_on} />
    <Field label="End date" name="ends_on" type="date" value={campaign?.ends_on} />
    <Field label="Creator target" name="creator_target" type="number" value={campaign?.creator_target ?? 0} min={0} max={100000} required />
    <Field label="Deliverable target" name="deliverable_target" type="number" value={campaign?.deliverable_target ?? 0} min={0} max={100000} required />
    <TextArea label="Objectives" name="objectives" value={campaign?.objectives} />
    <TextArea label="Campaign brief" name="brief" value={campaign?.brief} max={30000} />
  </Operation>;
}

export async function NewCampaign({ agencyId, initialClient }: { agencyId: string; initialClient?: string }) {
  const scope = await getOperationsScope(agencyId);
  const root = "/workspaces/" + agencyId + "/campaigns";
  const [clients, assignees] = await Promise.all([listClients(agencyId), scope.canWrite ? listAssignees(agencyId) : []]);
  return <AgencyFrame agencyId={agencyId} module="campaigns">
    <AgencyHeading title="New campaign"><DetailLink href={root}>Campaigns</DetailLink></AgencyHeading>
    {scope.canWrite ? <Panel title="Campaign details">
      {clients.some((item) => item.status !== "archived") ? <CampaignForm agencyId={agencyId} clients={clients} assignees={assignees} actor={scope.user.id} initialClient={initialClient} />
        : <p>Create a <Link href={root + "/clients/new"}>client</Link> first.</p>}
    </Panel> : <p>Campaign creation requires operations write access.</p>}
  </AgencyFrame>;
}

function ClientForm({ agencyId, item }: { agencyId: string; item?: Client }) {
  return <Operation agencyId={agencyId} scope={{ operation: "client", id: item?.id, version: item?.version }} submit={item ? "Save client" : "Create client"}>
    <Field label="Brand name" name="name" value={item?.name} maxLength={120} required />
    <Field label="Industry" name="industry" value={item?.industry} maxLength={120} />
    <Field label="Website" name="website" value={item?.website} type="url" maxLength={2048} />
    <Field label="Contact name" name="contact_name" value={item?.contact_name} maxLength={120} />
    <Field label="Contact email" name="contact_email" value={item?.contact_email} type="email" maxLength={254} />
    <Field label="Contact phone" name="contact_phone" value={item?.contact_phone} type="tel" maxLength={60} />
    <StatusSelect label="Client status" current={item?.status ?? "active"} values={item ? clientStatuses : ["active", "inactive"]} />
    <TextArea label="Internal notes" name="notes" value={item?.notes} />
  </Operation>;
}

export async function ClientDirectory({ agencyId }: { agencyId: string }) {
  const [{ canWrite }, clients] = await Promise.all([getOperationsScope(agencyId), listClients(agencyId)]);
  const root = "/workspaces/" + agencyId + "/campaigns";
  return <AgencyFrame agencyId={agencyId} module="campaigns">
    <AgencyHeading title="Clients"><DetailLink href={root}>Campaigns</DetailLink>
      {canWrite && <Link className="button primary" href={root + "/clients/new"}>New client</Link>}</AgencyHeading>
    <Panel title="Client directory">{clients.length ? <div className="table-scroll"><table>
      <thead><tr><th>Brand</th><th>Industry</th><th>Contact</th><th>Status</th></tr></thead>
      <tbody>{clients.map((item) => <tr key={item.id}><td><Link href={root + "/clients/" + item.id}>{item.name}</Link></td>
        <td>{item.industry ?? "—"}</td><td>{item.contact_name ?? item.contact_email ?? "—"}</td><td><StatusChip>{label(item.status)}</StatusChip></td></tr>)}</tbody>
    </table></div> : <p className="muted">No clients yet.</p>}</Panel>
  </AgencyFrame>;
}

export async function ClientPage({ agencyId, id }: { agencyId: string; id?: string }) {
  const [{ canWrite }, data] = await Promise.all([getOperationsScope(agencyId), id ? getClient(agencyId, id) : null]);
  const item = data?.client;
  const root = "/workspaces/" + agencyId + "/campaigns";
  return <AgencyFrame agencyId={agencyId} module="campaigns">
    <AgencyHeading title={item?.name ?? "New client"}><DetailLink href={root + "/clients"}>Clients</DetailLink>
      {canWrite && item && item.status !== "archived" && <DetailLink href={root + "/new?client=" + item.id}>New campaign</DetailLink>}
    </AgencyHeading>
    {item && <Panel title="Client profile">
      <p><StatusChip>{label(item.status)}</StatusChip> {item.industry}</p>
      {item.website && <p><SafeUrl value={item.website}>{item.website}</SafeUrl></p>}
      <p>{[item.contact_name, item.contact_email, item.contact_phone].filter(Boolean).join(" · ") || "No contact details."}</p>
      {item.notes && <p className="agency-pre">{item.notes}</p>}
    </Panel>}
    {canWrite && item?.status !== "archived" && <Panel title={item ? "Edit client" : "Client details"}><ClientForm agencyId={agencyId} item={item} /></Panel>}
    {!item && !canWrite && <p>Client creation requires operations write access.</p>}
    {data && <Panel title="Associated campaigns">
      {data.campaigns.length ? <ul className="agency-list">{data.campaigns.map((campaign) =>
        <li key={campaign.id}><Link href={root + "/" + campaign.id}>{campaign.name}</Link><StatusChip>{label(campaign.status)}</StatusChip></li>)}</ul>
        : <p className="muted">No associated campaigns.</p>}
    </Panel>}
  </AgencyFrame>;
}

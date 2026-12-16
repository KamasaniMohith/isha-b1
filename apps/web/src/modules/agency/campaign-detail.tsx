import Link from "next/link";
import { StatusChip } from "@/modules/operations/status-chip";
import { CampaignForm } from "./campaign-directory";
import { campaignProgress, localDate } from "./metrics";
import { deliverableTransitions, deliveryLabels, isRosterMember, label, nextCampaignStage, participationStages } from "./model";
import type { Assignment, Campaign, Creator, Deliverable, DeliveryEvent, Terms } from "./model";
import { DeliveryFields } from "./operation-form";
import { getBudget, getCampaign, getCampaignActivity, getDeliverableHistory, getOperationsScope, getTerms, listAssignees, listClients, listCreators } from "./queries";
import { ActivityList, AgencyFrame, AgencyHeading, DetailLink, Field, MoneyPanel, Operation, Panel, SafeUrl, StatusSelect, TextArea } from "./ui";

const campaignTabs = [
  ["overview", "Overview"], ["creators", "Creators"], ["deliverables", "Deliverables"], ["timeline", "Timeline"],
  ["brief", "Brief and documents"], ["communications", "Communications"], ["budget", "Budget"], ["activity", "Activity"],
] as const;

type CampaignProps = { agencyId: string; campaign: Campaign; editable: boolean };

async function CampaignOverview({ agencyId, campaign, editable, progress }: CampaignProps & { progress: ReturnType<typeof campaignProgress> }) {
  const [clients, assignees, scope] = await Promise.all([listClients(agencyId), listAssignees(agencyId), getOperationsScope(agencyId)]);
  const client = clients.find((item) => item.id === campaign.client_id);
  const manager = assignees.find((item) => item.user_id === campaign.manager_id);
  const next = nextCampaignStage(campaign.status);
  return <>
    <Panel title="Campaign progress">
      <div className="agency-stats">
        <span><strong>{progress.roster} / {campaign.creator_target}</strong> roster / target</span>
        <span><strong>{progress.confirmed}</strong> confirmed, active or completed</span>
        <span><strong>{progress.complete} / {progress.total}</strong> recorded published / planned</span>
        <span><strong>{campaign.deliverable_target}</strong> deliverable target</span>
        <span><strong>{progress.overdue}</strong> overdue</span>
      </div>
      {progress.attention.length > 0 && <p className="muted">{progress.attention.join(" · ")}</p>}
    </Panel>
    <Panel title="Campaign details">
      <dl className="agency-definitions">
        <dt>Client</dt><dd>{client ? <Link href={"/workspaces/" + agencyId + "/campaigns/clients/" + client.id}>{client.name}</Link> : "—"}</dd>
        <dt>Manager</dt><dd>{manager ? (manager.user_id === scope.user.id ? "You" : label(manager.role) + " · " + manager.user_id.slice(0, 8)) : campaign.manager_id ? "Previous assignee" : "Unassigned"}</dd>
        <dt>Dates</dt><dd>{campaign.starts_on ?? "Unscheduled"} → {campaign.ends_on ?? "Unscheduled"}</dd>
        <dt>Objectives</dt><dd className="agency-pre">{campaign.objectives ?? "No objectives recorded."}</dd>
      </dl>
      {editable && <details><summary>Edit campaign</summary>
        <CampaignForm agencyId={agencyId} clients={clients} assignees={assignees} actor={scope.user.id} campaign={campaign} />
      </details>}
    </Panel>
    {editable && <Panel title="Lifecycle">
      {next && <Operation agencyId={agencyId} scope={{ operation: "campaignStage", id: campaign.id, version: campaign.version }} submit={"Move to " + label(next)} compact>
        <input type="hidden" name="status" value={next} />
      </Operation>}
      <details><summary>Archive campaign</summary><p className="muted">Publish or cancel all open deliverables before archiving. Campaign history stays available.</p>
        <Operation agencyId={agencyId} scope={{ operation: "campaignStage", id: campaign.id, version: campaign.version }} submit="Confirm archive" compact>
          <input type="hidden" name="status" value="archived" />
        </Operation>
      </details>
    </Panel>}
  </>;
}

async function CampaignRoster({ agencyId, campaign, assignments, editable }: CampaignProps & { assignments: Assignment[] }) {
  const [{ finance }, [creators], commercial] = await Promise.all([
    getOperationsScope(agencyId), listCreators(agencyId), getTerms(agencyId, campaign.id),
  ]);
  const assigned = new Set(assignments.map((item) => item.creator_id));
  const choices = creators.filter((item) => item.status !== "archived" && !assigned.has(item.id));
  const creatorMap = new Map(creators.map((item) => [item.id, item]));
  const terms = new Map(commercial.map((item) => [item.assignment_id, item]));
  return <>
    {editable && <Panel title="Add creator">
      {choices.length ? <Operation agencyId={agencyId} scope={{ operation: "assignment", campaignId: campaign.id }} submit="Add to campaign">
        <label>Creator<select name="creator_id" aria-label="Creator" required defaultValue=""><option value="">Select a creator</option>
          {choices.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <TextArea label="Agreed deliverable requirements" name="requirements" />
      </Operation> : <p className="muted">No unassigned creators are available. <Link href={"/workspaces/" + agencyId + "/creators"}>Open Creator CRM</Link></p>}
    </Panel>}
    <Panel title="Campaign roster">
      {assignments.length ? assignments.map((item) => <RosterRecord key={item.id} agencyId={agencyId} campaign={campaign} editable={editable}
        item={item} creator={creatorMap.get(item.creator_id)} finance={finance} terms={terms.get(item.id)} />)
        : <p className="muted">No creators assigned.</p>}
    </Panel>
  </>;
}

function RosterRecord({ agencyId, campaign, editable, item, creator, finance, terms }: CampaignProps & {
  item: Assignment; creator?: Creator; finance: boolean; terms?: Terms;
}) {
  return <article className="agency-record">
    <h3><Link href={"/workspaces/" + agencyId + "/creators/" + item.creator_id}>{creator?.name ?? "Creator"}</Link> <StatusChip>{label(item.status)}</StatusChip></h3>
    {item.requirements && <p className="agency-pre">{item.requirements}</p>}
    {editable && item.status !== "archived" && <details>
      <summary>Edit participation</summary>
      <Operation agencyId={agencyId} scope={{ operation: "assignment", id: item.id, campaignId: campaign.id, version: item.version }} submit="Save participation">
        <StatusSelect label="Participation stage" current={item.status} values={participationStages} />
        <TextArea label="Agreed deliverable requirements" name="requirements" value={item.requirements} />
      </Operation>
    </details>}
    {finance && <details><summary>Commercial terms</summary>
      <MoneyPanel agencyId={agencyId} scope={{ operation: "terms", campaignId: campaign.id, id: item.id }}
        title="Assignment terms" money={terms ?? null} terms={terms?.terms} finance editable={editable && isRosterMember(item.status)} />
    </details>}
  </article>;
}

async function CampaignDeliverables({ agencyId, campaign, editable, assignments, deliverables, today }: CampaignProps & {
  assignments: Assignment[]; deliverables: Deliverable[]; today: string;
}) {
  const [events, [creators]] = await Promise.all([getDeliverableHistory(agencyId, campaign.id), listCreators(agencyId)]);
  const names = new Map(creators.map((creator) => [creator.id, creator.name]));
  const roster = new Map(assignments.map((item) => [item.id, item]));
  const choices = assignments.filter((item) => isRosterMember(item.status));
  const history = new Map<string, DeliveryEvent[]>();
  for (const event of events) {
    const items = history.get(event.deliverable_id);
    if (items) items.push(event);
    else history.set(event.deliverable_id, [event]);
  }
  return <>
    {editable && campaign.status !== "completed" && <Panel title="Add deliverable">
      {choices.length ? <Operation agencyId={agencyId} scope={{ operation: "deliverable", campaignId: campaign.id }} submit="Create deliverable">
        <label>Assigned creator<select name="assignment_id" defaultValue="" required><option value="">Select a creator</option>
          {choices.map((item) => <option key={item.id} value={item.id}>{names.get(item.creator_id) ?? "Creator"}</option>)}
        </select></label>
        <DeliverableFields />
      </Operation> : <p className="muted">Add a creator to the roster before creating deliverables.</p>}
    </Panel>}
    <Panel title="Deliverable tracker">
      {deliverables.length ? deliverables.map((item) => {
        const assignment = roster.get(item.assignment_id);
        return <DeliveryRecord key={item.id} agencyId={agencyId} campaign={campaign} editable={editable && Boolean(assignment && isRosterMember(assignment.status))}
          item={item} creator={assignment && names.get(assignment.creator_id)} events={history.get(item.id) ?? []} today={today} />;
      }) : <p className="muted">No deliverables recorded.</p>}
    </Panel>
  </>;
}

function DeliverableFields({ item }: { item?: Deliverable }) {
  return <>
    <Field label="Deliverable type" name="kind" value={item?.kind} maxLength={80} required />
    <Field label="Platform" name="platform" value={item?.platform} maxLength={40} required />
    <Field label="Due date" name="due_on" type="date" value={item?.due_on} required />
    <TextArea label="Description and requirements" name="description" value={item?.description} />
  </>;
}

function DeliveryRecord({ agencyId, campaign, editable, item, creator, events, today }: CampaignProps & {
  item: Deliverable; creator?: string; events: DeliveryEvent[]; today: string;
}) {
  const stages = deliverableTransitions[item.status];
  return <article className="agency-record">
    <h3>{item.kind} · {creator ?? "Creator"} <StatusChip>{label(item.status)}</StatusChip>
      {stages.length > 0 && item.due_on < today && <StatusChip>Overdue</StatusChip>}</h3>
    <p className="muted">{item.platform} · Due {item.due_on} · {item.revision} submission revisions</p>
    {item.description && <p className="agency-pre">{item.description}</p>}
    {editable && stages.length > 0 && <>
      <details><summary>Update deliverable status</summary>
        <Operation agencyId={agencyId} scope={{ operation: "deliveryEvent", campaignId: campaign.id, id: item.id, version: item.version }} submit="Record status update">
          <DeliveryFields key={item.version} stages={stages.map((stage) => [stage, deliveryLabels[stage]])} />
        </Operation>
      </details>
      <details><summary>Edit requirements or due date</summary>
        <Operation agencyId={agencyId} scope={{ operation: "deliverable", campaignId: campaign.id, id: item.id, version: item.version }} submit="Save deliverable">
          <DeliverableFields item={item} />
        </Operation>
      </details>
    </>}
    {events.length > 0 && <details open><summary>Submission and review history</summary>
      <ol className="agency-list">{events.map((event) => <li key={event.id}>
        <strong>{label(event.stage)} · Revision {event.revision}</strong>
        <span className="muted"><time dateTime={event.recorded_at}>{event.occurred_on ?? event.recorded_at.slice(0, 10)}</time></span>
        {event.url && <SafeUrl value={event.url}>{event.stage === "published" ? "Publication link" : "Submission link"}</SafeUrl>}
        {event.notes && <span className="agency-pre">{event.notes}</span>}
        {event.evidence_label && <span>{event.evidence_url ? <SafeUrl value={event.evidence_url}>{event.evidence_label}</SafeUrl> : event.evidence_label} · Manual evidence</span>}
      </li>)}</ol>
    </details>}
  </article>;
}

export async function CampaignDetail({ agencyId, id, tab }: { agencyId: string; id: string; tab?: string }) {
  const [scope, { campaign, assignments, deliverables }] = await Promise.all([getOperationsScope(agencyId), getCampaign(agencyId, id)]);
  const view = campaignTabs.find(([key]) => key === tab)?.[0] ?? "overview";
  const root = "/workspaces/" + agencyId + "/campaigns";
  const props = { agencyId, campaign, editable: scope.canWrite && campaign.status !== "archived" };
  const today = localDate(new Date(), scope.agency.timezone);
  const progress = campaignProgress(campaign, assignments, deliverables, today);

  return <AgencyFrame agencyId={agencyId} module="campaigns">
    <AgencyHeading title={campaign.name}><StatusChip>{label(campaign.status)}</StatusChip><DetailLink href={root}>Campaigns</DetailLink></AgencyHeading>
    <nav aria-label="Campaign sections" className="agency-tabs">{campaignTabs.map(([key, name]) => <Link key={key}
      aria-current={view === key ? "page" : undefined} href={root + "/" + id + "?tab=" + key}>{name}</Link>)}</nav>
    {view === "overview" && <CampaignOverview {...props} progress={progress} />}
    {view === "creators" && <CampaignRoster {...props} assignments={assignments} />}
    {view === "deliverables" && <CampaignDeliverables {...props} assignments={assignments} deliverables={deliverables} today={today} />}
    {view === "timeline" && <Panel title="Campaign timeline">
      <p>Start {campaign.starts_on ?? "unscheduled"} · End {campaign.ends_on ?? "unscheduled"} · {scope.agency.timezone}</p>
      {deliverables.length > 0 ? <ul className="agency-list">{deliverables.map((item) => <li key={item.id}><time>{item.due_on}</time>
        <strong>{item.kind}</strong><StatusChip>{label(item.status)}</StatusChip></li>)}</ul> : <p className="muted">No deliverable deadlines recorded.</p>}
    </Panel>}
    {view === "brief" && <><Panel title="Campaign brief"><p className="agency-pre">{campaign.brief ?? "No brief recorded."}</p>
      {props.editable && <DetailLink href={root + "/" + id}>Edit brief in Overview</DetailLink>}</Panel>
      <Panel title="Documents"><p>Document intake and extraction are planned for a later phase.</p></Panel></>}
    {view === "communications" && <Panel title="Communications"><p>Campaign communications are planned for a later phase.</p></Panel>}
    {view === "budget" && <MoneyPanel agencyId={agencyId} scope={{ operation: "budget", id }} title="Campaign budget"
      money={await getBudget(agencyId, id)} finance={scope.finance} editable={props.editable} />}
    {view === "activity" && <Panel title="Campaign activity">
      <ActivityList items={await getCampaignActivity(agencyId, id)} actor={scope.user.id} timezone={scope.agency.timezone} />
    </Panel>}
  </AgencyFrame>;
}

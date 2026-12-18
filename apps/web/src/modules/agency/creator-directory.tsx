import Link from "next/link";
import { StatusChip } from "@/modules/operations/status-chip";
import { label, relationshipStages } from "./model";
import type { Creator, Handle } from "./model";
import { getCreator, getOperationsScope, listAssignees, listCampaigns, listCreators } from "./queries";
import type { Assignees } from "./queries";
import { ActivityList, AgencyFrame, AgencyHeading, Assignee, DetailLink, Field, MoneyPanel, Operation, Panel, StatusSelect, TextArea } from "./ui";

type Search = Record<string, string | string[] | undefined>;
function param(value: Search[string]) { return typeof value === "string" ? value : ""; }

export async function CreatorDirectory({ agencyId, search }: { agencyId: string; search: Search }) {
  const [{ canWrite }, [creators, handles]] = await Promise.all([getOperationsScope(agencyId), listCreators(agencyId)]);
  const root = "/workspaces/" + agencyId + "/creators";
  const q = param(search.q).toLowerCase();
  const stage = param(search.stage);
  const platform = param(search.platform);
  const sort = param(search.sort);
  const identities = new Map<string, Handle[]>();
  for (const handle of handles) {
    const existing = identities.get(handle.creator_id);
    if (existing) existing.push(handle);
    else identities.set(handle.creator_id, [handle]);
  }
  const rows = creators.filter((item) => {
    const socials = identities.get(item.id) ?? [];
    return (stage === "all" || (stage ? item.status === stage : item.status !== "archived"))
      && (!platform || socials.some((social) => social.platform_key === platform))
      && (!q || [item.name, item.niche, item.tags, item.location, ...socials.map((social) => social.handle)].join(" ").toLowerCase().includes(q));
  });
  if (sort === "followers") rows.sort((a, b) => (b.followers ?? -1) - (a.followers ?? -1));
  if (sort === "recent") rows.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  const platforms = Array.from(new Set(handles.map((item) => item.platform_key))).sort();
  return <AgencyFrame agencyId={agencyId} module="creators">
    <AgencyHeading title="Creators">{canWrite && <Link className="button primary" href={root + "/new"}>New creator</Link>}</AgencyHeading>
    <form className="agency-filters">
      <Field label="Search creators" name="q" type="search" value={param(search.q)} />
      <label>Relationship<select name="stage" defaultValue={stage}><option value="">Current relationships</option><option value="all">All stages</option>
        {relationshipStages.map((value) => <option key={value} value={value}>{label(value)}</option>)}</select></label>
      <label>Platform<select name="platform" defaultValue={platform}><option value="">All platforms</option>
        {platforms.map((value) => <option key={value} value={value}>{label(value)}</option>)}</select></label>
      <label>Sort<select name="sort" defaultValue={sort}><option value="">Name</option><option value="followers">Followers</option><option value="recent">Recently updated</option></select></label>
      <button className="button" type="submit">Apply filters</button>
    </form>
    <Panel title="Creator CRM">{rows.length ? <div className="table-scroll"><table>
      <thead><tr><th>Creator</th><th>Platforms</th><th>Niche</th><th>Location</th><th>Followers</th><th>Relationship</th></tr></thead>
      <tbody>{rows.map((item) => <tr key={item.id}>
        <td><Link href={root + "/" + item.id}>{item.name}</Link></td>
        <td>{identities.get(item.id)?.map((social) => social.platform + " @" + social.handle).join(" · ") ?? "—"}</td>
        <td>{item.niche ?? "—"}</td><td>{item.location ?? "—"}</td><td>{item.followers?.toLocaleString() ?? "—"}</td><td><StatusChip>{label(item.status)}</StatusChip></td>
      </tr>)}</tbody>
    </table></div> : <p className="muted">No creators match these filters.</p>}</Panel>
    <p className="muted">External creator discovery is planned for a later phase.</p>
  </AgencyFrame>;
}

function SocialFields({ item }: { item?: Handle }) {
  return <>
    <Field label="Platform" name="platform" value={item?.platform} maxLength={40} required />
    <Field label="Social handle" name="handle" value={item?.handle} maxLength={161} required />
  </>;
}

function CreatorForm({ agencyId, item, assignees, actor }: { agencyId: string; item?: Creator; assignees: Assignees; actor: string }) {
  return <Operation agencyId={agencyId} scope={{ operation: "creator", id: item?.id, version: item?.version }} submit={item ? "Save creator" : "Create creator"}>
    <Field label="Creator name" name="name" value={item?.name} maxLength={120} required />
    {!item && <SocialFields />}
    <Field label="Email" name="email" value={item?.email} type="email" maxLength={254} />
    <Field label="Phone" name="phone" value={item?.phone} type="tel" maxLength={60} />
    <Field label="Location" name="location" value={item?.location} maxLength={160} />
    <Field label="Niche" name="niche" value={item?.niche} maxLength={120} />
    <Field label="Tags" name="tags" value={item?.tags} maxLength={600} />
    <Field label="Followers" name="followers" value={item?.followers} type="number" min={0} max={2147483647} />
    <Field label="Engagement (%)" name="engagement_percent" value={item?.engagement_percent} type="number" min={0} max={100} step={0.01} />
    <Assignee title="Relationship owner" name="relationship_owner_id" selected={item?.relationship_owner_id} options={assignees} actor={actor} />
    {item && <StatusSelect label="Relationship stage" current={item.status} values={relationshipStages} />}
    <TextArea label="Internal notes" name="notes" value={item?.notes} />
  </Operation>;
}

export async function CreatorPage({ agencyId, id }: { agencyId: string; id?: string }) {
  const scope = await getOperationsScope(agencyId);
  const [detail, assignees, campaigns] = await Promise.all([
    id ? getCreator(agencyId, id) : null, scope.canWrite ? listAssignees(agencyId) : [], id ? listCampaigns(agencyId) : [],
  ]);
  const item = detail?.creator;
  const editable = scope.canWrite && item?.status !== "archived";
  const root = "/workspaces/" + agencyId;
  const names = new Map(campaigns.map((campaign) => [campaign.id, campaign.name]));
  return <AgencyFrame agencyId={agencyId} module="creators">
    <AgencyHeading title={item?.name ?? "New creator"}><DetailLink href={root + "/creators"}>Creators</DetailLink></AgencyHeading>
    {item && <Panel title="Profile">
      <p><StatusChip>{label(item.status)}</StatusChip> {item.niche} {item.location && "· " + item.location}</p>
      <p>{[item.email, item.phone, item.tags].filter(Boolean).join(" · ") || "No contact details or tags."}</p>
      <p>Followers {item.followers?.toLocaleString() ?? "—"} · Engagement {item.engagement_percent == null ? "—" : item.engagement_percent + "%"}</p>
      {item.notes && <p className="agency-pre">{item.notes}</p>}
    </Panel>}
    {editable && <Panel title={item ? "Edit creator" : "Creator details"}><CreatorForm agencyId={agencyId} item={item} assignees={assignees} actor={scope.user.id} /></Panel>}
    {!item && !editable && <p>Creator creation requires operations write access.</p>}
    {detail && <>
      <Panel title="Social handles">
        <ul className="agency-list">{detail.handles.map((handle) => <li key={handle.id}>
          <strong>{handle.platform} @{handle.handle}</strong>
          {editable && <details><summary>Edit handle</summary><Operation agencyId={agencyId}
            scope={{ operation: "handle", creatorId: detail.creator.id, id: handle.id }} submit="Save handle"><SocialFields item={handle} /></Operation></details>}
        </li>)}</ul>
        {editable && <details><summary>Add social handle</summary><Operation agencyId={agencyId} scope={{ operation: "handle", creatorId: detail.creator.id }}
          submit="Add handle"><SocialFields /></Operation></details>}
      </Panel>
      <MoneyPanel agencyId={agencyId} scope={{ operation: "rate", id: detail.creator.id }} title="Creator rate" money={detail.rate}
        finance={scope.finance} editable={editable} />
      <Panel title="Campaign participation">
        {detail.assignments.length ? <ul className="agency-list">{detail.assignments.map((entry) =>
          <li key={entry.campaign_id}><Link href={root + "/campaigns/" + entry.campaign_id}>{names.get(entry.campaign_id) ?? "Campaign"}</Link>
            <StatusChip>{label(entry.status)}</StatusChip></li>)}</ul> : <p className="muted">No campaigns assigned.</p>}
      </Panel>
      <Panel title="Relationship history"><ActivityList items={detail.activity} actor={scope.user.id} timezone={scope.agency.timezone} /></Panel>
    </>}
  </AgencyFrame>;
}

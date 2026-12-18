"use client";

import { useState } from "react";
import Link from "next/link";
import { Composer } from "./composer";
import { statusTone, workforceRoles } from "./presentation";
import type { CampaignContext, OverviewSample } from "./presentation";
import type { WorkspaceMetrics } from "@/modules/agency/metrics";
import { label } from "@/modules/agency/model";
import { StatusChip } from "./status-chip";

const healthLabels = ["campaigns", "creators", "deliverables done", "overdue", "pending approvals", "need attention"];

type LiveOverview = {
  metrics: WorkspaceMetrics; campaignHref: string; contexts: CampaignContext[];
  activity: { id: string; action: string; entity_type: string; date: string; campaign_id: string | null }[];
};

export function OperationsOverview({ name, commandHref, sample, live }: {
  name: string; commandHref: string; sample?: OverviewSample; live?: LiveOverview;
}) {
  const [attention, setAttention] = useState<number | null>(0);
  const [selectedCampaign, selectCampaign] = useState(0);
  const [activity, setActivity] = useState<number | null>(null);
  const campaign = sample?.campaigns[selectedCampaign];
  const health = sample ? [sample.campaigns.length, 80, 112, 5, sample.approvals.length, sample.attention.length] : [];
  return (
    <div className={live ? "operations-stack agency-overview" : "operations-stack"}>
      <div className="overview-heading">
        <h1>{name} · Operations HQ</h1>
        {sample && <span className="muted">Tuesday · sample data</span>}
      </div>
      <section className="panel briefing" aria-label="Executive briefing">
        <p>{sample ? <>Your workforce reviewed six campaigns this morning. <strong>{sample.attention.length} issues</strong> need you, <strong>{sample.approvals.length} actions</strong> await approval, and Glow Skincare is on schedule.</>
          : <>Live AI execution is not connected yet. Explore the suggested commands to draft an objective.</>}</p>
        <Composer compact preview={Boolean(sample)} campaigns={sample?.campaigns ?? live?.contexts} />
      </section>
      <div className="health-strip" aria-label="Operational health">
        {live ? <>
          <span><strong>{live.metrics.campaigns}</strong> campaigns</span>
          <span><strong>{live.metrics.active}</strong> active campaigns</span>
          <span><strong>{live.metrics.creators}</strong> creators</span>
          <span><strong>{live.metrics.complete} / {live.metrics.deliverables}</strong> recorded published</span>
          <span><strong>{live.metrics.overdue}</strong> overdue</span>
          <span><strong>{live.metrics.attention.length}</strong> need attention</span>
        </> : healthLabels.map((label, index) => (
          <span key={label}><strong aria-label={sample ? undefined : "Unavailable"}>{health[index] ?? "—"}</strong> {label}</span>
        ))}
      </div>
      <section className="panel">
        <h2>Active executions</h2>
        <div className="product-flex muted">
          <span>No active executions.</span>
          <Link className="button" href={commandHref + "?tab=history"} prefetch={false}>View execution history{sample ? " (1)" : ""}</Link>
        </div>
      </section>
      <div className="overview-grid">
        <section className="panel">
          <h2>Attention centre{sample && ` · ${sample.attention.length}`}</h2>
          {sample ? <div className="attention-scroll">{sample.attention.map((item, index) => (
            <div className="attention-item" key={item.title}>
              <button className="product-row selectable" type="button" aria-expanded={attention === index}
                onClick={() => setAttention(attention === index ? null : index)}>
                <span className={`severity-line border-${statusTone(item.level)}`}/>
                <span className="row-grow">{item.title}</span><span className="muted desktop-only">{item.agency}</span><StatusChip>{item.level}</StatusChip>
              </button>
              {attention === index && <div className="attention-detail"><p className="muted">{item.detail}</p>
                <div className="product-flex"><Link className="button primary" href={commandHref}>{item.action}</Link>
                  <button type="button" className="button preview-action" disabled>Mark handled</button>
                </div>
              </div>}
            </div>
          ))}</div> : live?.metrics.attention.length ? <ul className="agency-list">
            {live.metrics.attention.map((item) => <li key={item.id}><Link href={live.campaignHref + "/" + item.id}>{item.name}</Link>
              <span className="muted">{item.attention.join(" · ")}</span></li>)}
          </ul> : <p className="empty-inset muted">No campaigns require attention.</p>}
        </section>
        <div className="operations-stack">
          <section className="panel">
            <h2>Workforce now</h2>
            {workforceRoles.map((role) => {
              const assignment = sample?.assignments[role];
              return <div className="product-row" key={role}>
                <span className="row-grow">{role}</span>
                {assignment && <span className="assignment muted" title={assignment}>{assignment}</span>}
                <StatusChip>{sample ? assignment ? "Awaiting approval" : "Idle" : "Not connected"}</StatusChip>
              </div>;
            })}
          </section>
          <section className="panel">
            <h2>Waiting for you{sample && ` · ${sample.approvals.length}`}</h2>
            {sample ? sample.approvals.slice(0, 3).map((approval) => (
              <div className="product-row" key={approval.title}><span className="row-grow">{approval.title}</span><StatusChip>{approval.kind}</StatusChip></div>
            )) : <p className="muted">No approvals to display yet.</p>}
          </section>
        </div>
      </div>
      <div className="overview-grid">
        <section className="panel">
          <h2>Campaigns</h2>
          <div className="table-scroll"><table>
            <thead><tr><th>Campaign</th><th>Delivered</th><th className="desktop-only">{live ? "Roster" : "Day"}</th><th>Status</th></tr></thead>
            <tbody>{sample ? sample.campaigns.map((item, index) => (
              <tr key={item.id} className={index === selectedCampaign ? "selected" : undefined}>
                <td><button type="button" className="campaign-select" aria-pressed={index === selectedCampaign}
                  onClick={() => selectCampaign(index)}>{item.label}</button></td>
                <td className="delivered-column"><progress aria-label={`${item.label} delivered`} value={item.delivered} max={100}/></td>
                <td className="mono desktop-only">{item.day}</td><td><StatusChip>{item.status}</StatusChip></td>
              </tr>
            )) : live?.metrics.progress.length ? live.metrics.progress.map((item) => <tr key={item.id}>
              <td><Link href={live.campaignHref + "/" + item.id}>{item.name}</Link></td>
              <td>{item.complete} / {item.total} recorded published</td><td className="desktop-only">{item.confirmed} / {item.roster} confirmed</td>
              <td><StatusChip>{label(item.status)}</StatusChip></td>
            </tr>) : <tr><td colSpan={4} className="muted">No campaigns yet.</td></tr>}</tbody>
          </table></div>
          {campaign && <div className="campaign-detail">
            <strong>{campaign.title}</strong>{" "}<StatusChip>{campaign.status}</StatusChip><p className="muted">{campaign.summary}</p>
            <div className="mono muted">{campaign.metrics}</div>
            <div className="product-flex"><button type="button" className="button primary preview-action" disabled>Open campaign</button>
              <Link className="button" href={commandHref + "?campaign=" + campaign.id}>Open in Command Center</Link>
            </div>
          </div>}
        </section>
        <section className="panel">
          <h2>{live ? "Recent activity" : "Accomplished"}</h2>
          {sample ? sample.accomplished.map((item, index) => (
            <div key={item.title}><button type="button" className="product-row selectable" aria-expanded={activity === index}
              onClick={() => setActivity(activity === index ? null : index)}><span className="mono muted">{item.time}</span>{item.title}</button>
              {activity === index && <p className="muted activity-detail">{item.detail}</p>}
            </div>
          )) : live?.activity.length ? <ul className="agency-list">{live.activity.map((item) => <li key={item.id}>
            {item.campaign_id ? <Link href={live.campaignHref + "/" + item.campaign_id + "?tab=activity"}>{label(item.entity_type)} · {label(item.action)}</Link>
              : <strong>{label(item.entity_type)} · {label(item.action)}</strong>}
            <span className="muted">{item.date}</span>
          </li>)}</ul> : <p className="muted">No operational activity yet.</p>}
        </section>
      </div>
      {live && <section className="panel"><h2>Upcoming deadlines · next 7 days</h2>
        {live.metrics.upcoming.length ? <ul className="agency-list">{live.metrics.upcoming.map((item) => <li key={item.id}>
          <time>{item.due_on}</time><Link href={live.campaignHref + "/" + item.campaign_id + "?tab=deliverables"}>{item.campaign} · {item.kind}</Link>
        </li>)}</ul> : <p className="muted">No upcoming deliverable deadlines.</p>}
      </section>}
    </div>
  );
}

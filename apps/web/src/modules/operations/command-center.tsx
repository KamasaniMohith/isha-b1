"use client";

import { useState } from "react";
import { Composer } from "./composer";
import { StatusChip } from "./status-chip";
import { lifecycleLabels, statusTone } from "./presentation";
import type { CampaignContext, Execution } from "./presentation";

type ResultTab = "findings" | "deliverable" | "evidence";

function EvidenceLabel({ label, sample }: { label: string; sample: boolean }) {
  return <span className="evidence-label">{sample && <span className="evidence-kind">SIM</span>}<span>{label}</span></span>;
}

export function ExecutionPresentation({ run, sample }: { run: Execution; sample: boolean }) {
  const [tab, setTab] = useState<ResultTab>("findings");
  const choices: [ResultTab, string][] = [
    ["findings", `Findings (${run.findings?.length ?? 0})`], ["deliverable", "Deliverable"], ["evidence", "Evidence"],
  ];

  return (
    <section className="panel execution-detail" aria-label="Selected execution">
      <header className="product-flex"><div className="row-grow">
        <h2>Objective · {run.time} · {run.context}</h2><strong className="objective-title">{run.objective}</strong>
      </div><StatusChip>{run.status}</StatusChip></header>
      <ol className="lifecycle" aria-label="Execution lifecycle">
        {lifecycleLabels.map((label, index) => {
          const state = run.steps[index] ?? "pending";
          return <li key={label} className={`step-${state}`} aria-label={`${label}: ${state}`} title={`${label}: ${state}`}>
            <i aria-hidden="true"/><span>{label}</span>
          </li>;
        })}
      </ol>
      {run.tasks.length > 0 && <div className="table-scroll"><table><thead><tr><th>Role</th><th>Task</th><th>Status</th></tr></thead>
        <tbody>{run.tasks.map((task) => <tr key={task.task}><td className="muted">{task.role}</td><td>{task.task}</td><td><StatusChip>{task.status}</StatusChip></td></tr>)}</tbody>
      </table></div>}
      {run.messages && run.messages.length > 0 && (
        <div className="execution-conversation" aria-label="Conversation">
          {run.messages.map((message) => (
            <p key={message.id} className={`conversation-bubble ${message.author === "requester" ? "outgoing" : "incoming"}`}>
              <span className="sr-only">{message.author === "requester" ? "Requester: " : "Workforce: "}</span>{message.text}
            </p>
          ))}
        </div>
      )}
      {run.status === "Running" && <p className="notice" role="status">Execution in progress.</p>}
      {run.status === "Failed" && <section className="notice error-notice" role="alert">
        <strong>Run failed</strong><p>{run.issue ?? "The objective did not complete."}</p>
        <button className="button" type="button" disabled>Retry</button>
      </section>}
      {run.status === "Cancelled" && <p className="note">Run cancelled. Completed steps remain in the timeline.</p>}
      {run.approval && <section className="panel approval-panel">
        <div className="product-flex"><h2 className="row-grow">Approval requested</h2><StatusChip>{run.approval.status}</StatusChip></div>
        <strong>{run.approval.title}</strong><p className="muted">{run.approval.detail}</p>
        {run.approval.status === "Pending approval" && <div className="product-flex">
          <button type="button" className="button primary" disabled>Approve</button>
          <button type="button" className="button danger" disabled>Reject</button>
          <button type="button" className="button" disabled>Review and edit</button>
        </div>}
      </section>}
      {(run.status === "Completed" || run.findings || run.deliverable || run.evidence) && (
        <div className="run-results">
          <div className="product-tabs" aria-label="Execution results">{choices.map(([key, label]) => (
            <button key={key} type="button" aria-pressed={tab === key} onClick={() => setTab(key)}>{label}</button>
          ))}</div>
          {tab === "findings" && (run.findings?.length ? run.findings.map((finding) => (
            <div className="finding" key={finding.title}><span className={`severity-line border-${finding.tone}`}/><div>
              <strong>{finding.title}</strong><p className="muted">{finding.detail}</p>
              {finding.evidence.map((label) => <EvidenceLabel key={label} label={label} sample={sample} />)}
            </div></div>
          )) : <p className="muted">No findings available.</p>)}
          {tab === "deliverable" && (run.deliverable ? <div><strong>{run.deliverable.title}</strong>{" "}
            {sample && <StatusChip>Generated · simulated</StatusChip>}
            <div className="table-scroll"><table><thead><tr>{run.deliverable.columns.map((column) => <th key={column}>{column}</th>)}</tr></thead>
              <tbody>{run.deliverable.rows.map((row) => <tr key={row.join("|")}>{row.map((cell, index) => <td key={index}>{statusTone(cell) === "neutral" ? cell : <StatusChip>{cell}</StatusChip>}</td>)}</tr>)}</tbody>
            </table></div>
          </div> : <p className="muted">No deliverable available.</p>)}
          {tab === "evidence" && (run.evidence?.length ? run.evidence.map((label) => <EvidenceLabel key={label} label={label} sample={sample} />)
            : <p className="muted">No evidence available.</p>)}
        </div>
      )}
    </section>
  );
}

export function CommandCenter({ preview, campaigns = [], runs = [], pending = 0, history, initialCampaign }: {
  preview?: boolean; campaigns?: readonly CampaignContext[]; runs?: readonly Execution[];
  pending?: number; history?: boolean; initialCampaign?: string;
}) {
  const [context, setContext] = useState(initialCampaign ?? "all");
  const [side, setSide] = useState<"context" | "history">(history ? "history" : "context");
  const [selected, setSelected] = useState<Execution>();
  const campaign = campaigns.find((item) => item.id === context);
  return (
    <div className="command-grid">
      <div className="operations-stack">
        <div className="section-heading">
          <h1>Command Center</h1>
          <p>Delegate an objective. You see the plan, the evidence and every approval gate.</p>
        </div>
        <section className="panel" aria-label="Command composer">
          <Composer preview={preview} campaigns={campaigns} context={context} onContext={setContext} />
        </section>
        {selected ? <ExecutionPresentation key={selected.id} run={selected} sample={Boolean(preview)} /> :
          <div className="panel conversation-empty muted">
            {preview ? "No objective selected. Pick a command above, or open one from History." : "No executions yet. Findings, deliverables and evidence will appear here when execution is connected."}
          </div>}
      </div>
      <aside className="panel command-context" aria-label="Execution context and history">
        <div className="product-tabs"><button type="button" aria-pressed={side === "context"} onClick={() => setSide("context")}>Context</button>
          <button type="button" aria-pressed={side === "history"} onClick={() => setSide("history")}>History</button></div>
        {side === "context" ? <div className="operations-stack">
          <div><h2>Campaign</h2>{campaign ? <><strong>{campaign.title}</strong><p className="muted">{campaign.summary}</p></> :
            <p className="muted">{campaigns.length ? `All ${campaigns.length} campaigns in scope.` : "No campaigns in scope."}</p>}</div>
          <div><h2>Documents</h2><p className="muted">{preview ? "None attached (simulated)." : "No documents attached."}</p></div>
          <div><h2>Approvals</h2>{preview ? <p>{pending} pending. External messages, payments and client reports always need you.</p> :
            <p className="muted">No approvals to display yet.</p>}</div>
        </div> : <div>{runs.length ? runs.map((run) => (
          <button type="button" className={`product-row selectable ${selected?.id === run.id ? "selected" : ""}`}
            key={run.id} onClick={() => setSelected(run)} aria-pressed={selected?.id === run.id}>
            <span className="row-grow">{run.objective}<small className="muted">{run.time} · {run.context}</small></span><StatusChip>{run.status}</StatusChip>
          </button>
        )) : <p className="muted">No execution history yet.</p>}
        {preview && <p className="note">Sample executions for visual review.</p>}</div>}
      </aside>
    </div>
  );
}

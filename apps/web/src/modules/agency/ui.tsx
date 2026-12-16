import Link from "next/link";
import type { ReactNode } from "react";
import { AppShell } from "@/components/app-shell";
import { getWorkspaces } from "@/modules/workspaces/queries";
import { StatusChip } from "@/modules/operations/status-chip";
import { saveOperation } from "./actions";
import type { OperationScope } from "./actions";
import { OperationForm } from "./operation-form";
import { getOperationsScope } from "./queries";
import type { Assignees } from "./queries";
import { label } from "./model";
import type { Activity, Money } from "./model";

export async function AgencyFrame({ agencyId, module, children }: {
  agencyId: string; module: "campaigns" | "creators" | "outreach" | "approvals"; children: ReactNode;
}) {
  const [{ agency, membership, user }, workspaces] = await Promise.all([getOperationsScope(agencyId), getWorkspaces()]);
  return <AppShell user={user} workspaces={workspaces} selected={{ ...agency, role: membership.role }} page={module}>
    <div className="operations-stack agency-page">{children}</div>
  </AppShell>;
}

export function AgencyHeading({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="agency-heading"><h1>{title}</h1><div className="product-flex">{children}</div></div>;
}

export function Panel({ title, children }: { title: string; children: ReactNode }) {
  return <section className="panel agency-panel"><h2>{title}</h2>{children}</section>;
}

export function Operation({ agencyId, scope, children, submit, compact }: {
  agencyId: string; scope: OperationScope; children: ReactNode; submit: string; compact?: boolean;
}) {
  return <OperationForm action={saveOperation.bind(null, agencyId, scope)} submit={submit} compact={compact}>{children}</OperationForm>;
}

export function Field({ label: title, name, value, type = "text", required, maxLength, min, max, step }: {
  label: string; name: string; value?: string | number | null; type?: string; required?: boolean;
  maxLength?: number; min?: number; max?: number; step?: number;
}) {
  return <label>{title}<input name={name} type={type} defaultValue={value ?? ""} required={required} maxLength={maxLength} min={min} max={max} step={step} /></label>;
}

export function TextArea({ label: title, name, value, max = 8000 }: { label: string; name: string; value?: string | null; max?: number }) {
  return <label>{title}<textarea name={name} defaultValue={value ?? ""} maxLength={max} rows={3} /></label>;
}

export function StatusSelect({ label: title, name = "status", current, values }: { label: string; name?: string; current: string; values: readonly string[] }) {
  return <label>{title}<select name={name} defaultValue={current}>{values.map((value) => <option key={value} value={value}>{label(value)}</option>)}</select></label>;
}

export function Assignee({ title, name, selected, options, actor }: {
  title: string; name: string; selected?: string | null; options: Assignees; actor: string;
}) {
  return <label>{title}<select name={name} defaultValue={selected ?? ""}>
    <option value="">Unassigned</option>
    {selected && !options.some((item) => item.user_id === selected) && <option value={selected}>Previous assignee</option>}
    {options.map(({ user_id, role }) => <option key={user_id} value={user_id}>{user_id === actor ? "You" : label(role) + " · " + user_id.slice(0, 8)}</option>)}
  </select></label>;
}

export function MoneyPanel({ agencyId, scope, title, money, finance, editable, terms }: {
  agencyId: string; scope: OperationScope; title: string; money: Money | null; finance: boolean; editable: boolean; terms?: string | null;
}) {
  return <Panel title={title}>
    {!finance ? <p className="muted">Finance access is required.</p> : <>
      <p>{money ? <strong>{money.currency} {money.amount.toLocaleString("en", { minimumFractionDigits: 2 })}</strong> : "No amount recorded."}</p>
      {terms && <p className="agency-pre">{terms}</p>}
      {editable && <Operation agencyId={agencyId} scope={{ ...scope, version: money?.version }} submit={"Save " + title.toLowerCase()}>
        <Field label="Amount" name="amount" type="number" min={0} step={0.01} value={money?.amount} required />
        <Field label="Currency" name="currency" maxLength={3} value={money?.currency} required />
        {scope.operation === "terms" && <TextArea label="Commercial terms" name="terms" value={terms} />}
      </Operation>}
    </>}
  </Panel>;
}

export function ActivityList({ items, actor, timezone }: {
  items: readonly Activity[]; actor: string; timezone: string;
}) {
  const date = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short", timeZone: timezone });
  if (!items.length) return <p className="muted">No activity recorded.</p>;
  return <ul className="agency-list">{items.map((item) => <li key={item.id}>
    <strong>{label(item.entity_type)} · {label(item.action)}</strong>
    {item.state && <StatusChip>{label(item.state)}</StatusChip>}
    <span className="muted">{date.format(new Date(item.created_at))} · {item.actor_id === actor ? "You" : "Workspace member"}</span>
  </li>)}</ul>;
}

export function DetailLink({ href, children }: { href: string; children: ReactNode }) {
  return <Link className="button" href={href}>{children}</Link>;
}

export function SafeUrl({ value, children }: { value: string; children: ReactNode }) {
  if (!/^https?:\/\//i.test(value)) return <>{children}</>;
  return <a href={value} target="_blank" rel="noopener noreferrer">{children}</a>;
}

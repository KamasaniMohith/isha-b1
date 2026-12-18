import Link from "next/link";
import { StatusChip } from "@/modules/operations/status-chip";
import { ActivityList, AgencyFrame, AgencyHeading, Field, Panel, TextArea } from "@/modules/agency/ui";
import { getOperationsScope } from "@/modules/agency/queries";
import { label } from "@/modules/agency/model";
import { createDueOutreachFollowUp, createOutreachDraft, createOutreachSequence, decideOutreachMessage, editOutreachDraft, manageOutreachSequence, recordSimulatedOutreachReply, requestOutreachApproval, simulateOutreachSend } from "./actions";
import { OutreachActionForm } from "./action-form";
import type { OutreachSequence } from "./model";
import { labelOutreach } from "./model";
import { getFollowUpManager, getOutreachConversation, listOutreachCandidates, listOutreachInbox, listPendingOutreachApprovals } from "./queries";
import { SequenceComposer } from "./sequence-composer";

type Search = Record<string, string | string[] | undefined>;
const textParam = (value: Search[string]) => typeof value === "string" ? value : "";
const rootPath = (agencyId: string) => "/workspaces/" + agencyId;
const candidateKey = (campaignId: string, creatorId: string) => campaignId + ":" + creatorId;

function CandidateSelect({ candidates }: { candidates: Awaited<ReturnType<typeof listOutreachCandidates>> }) {
  return <label>Assigned creator and campaign
    <select name="candidate" required defaultValue="">
      <option value="" disabled>Select a campaign creator</option>
      {candidates.map(({ campaign, creator, handles }) => <option key={candidateKey(campaign.id, creator.id)} value={candidateKey(campaign.id, creator.id)}>
        {campaign.name} · {creator.name}{creator.email ? " · " + creator.email : ""}{handles.length ? " · " + handles.join(", ") : ""}
      </option>)}
    </select>
  </label>;
}

function SectionTabs({ agencyId, active }: { agencyId: string; active: string }) {
  const base = rootPath(agencyId) + "/outreach";
  return <nav className="agency-tabs" aria-label="Outreach sections">
    {[
      ["inbox", "Inbox"],
      ["sequences", "Sequences"],
      ["follow-ups", "Follow-ups"],
    ].map(([value, name]) => <Link key={value} href={value === "inbox" ? base : base + "?view=" + value}
      aria-current={active === value ? "page" : undefined}>{name}</Link>)}
  </nav>;
}

function sequenceConversation(sequence: OutreachSequence, conversations: Awaited<ReturnType<typeof getFollowUpManager>>["conversations"]) {
  return conversations.find((conversation) => conversation.id === sequence.conversation_id);
}

export async function OutreachWorkspace({ agencyId, search }: { agencyId: string; search: Search }) {
  const view = ["sequences", "follow-ups"].includes(textParam(search.view)) ? textParam(search.view) : "inbox";
  const [{ canWrite, agency }, candidates, inbox, followUps] = await Promise.all([
    getOperationsScope(agencyId),
    listOutreachCandidates(agencyId),
    listOutreachInbox(agencyId),
    getFollowUpManager(agencyId),
  ]);
  const query = textParam(search.q).trim().toLowerCase();
  const status = textParam(search.status);
  const visible = inbox.filter(({ conversation, creator, campaign, latestMessage }) =>
    (!status || conversation.status === status)
    && (!query || [creator.name, creator.email, campaign.name, latestMessage?.subject, latestMessage?.body]
      .filter(Boolean).join(" ").toLowerCase().includes(query)));
  const base = rootPath(agencyId);
  const candidateOptions = candidates.map(({ campaign, creator, handles }) => ({
    value: candidateKey(campaign.id, creator.id),
    label: campaign.name + " · " + creator.name + (creator.email ? " · " + creator.email : "")
      + (handles.length ? " · " + handles.join(", ") : ""),
  }));
  const nowText = (value: string) => new Intl.DateTimeFormat("en", {
    dateStyle: "medium", timeStyle: "short",
    timeZone: agency.timezone,
  }).format(new Date(value));
  const campaignNames = new Map(followUps.campaigns.map((campaign) => [campaign.id, campaign.name]));
  const creatorNames = new Map(followUps.creators.map((creator) => [creator.id, creator.name]));

  return <AgencyFrame agencyId={agencyId} module="outreach">
    <AgencyHeading title="Outreach">
      <span className="muted">Manual drafts and simulated communication only</span>
    </AgencyHeading>
    <SectionTabs agencyId={agencyId} active={view} />

    {view === "inbox" && <>
      {canWrite && <details className="panel outreach-compose">
        <summary>Write a manual draft</summary>
        {candidates.length ? <OutreachActionForm action={createOutreachDraft.bind(null, agencyId)}
          submit="Save manual draft" pendingLabel="Saving draft…">
          <CandidateSelect candidates={candidates} />
          <p className="muted">Personalization context is read from the selected creator’s existing CRM record. No AI-generated text is used.</p>
          <Field label="Subject" name="subject" maxLength={200} required />
          <TextArea label="Message" name="body" max={10000} />
        </OutreachActionForm> : <p className="muted">Add a creator to a campaign shortlist before drafting outreach.</p>}
      </details>}
      <form className="agency-filters">
        <Field label="Search conversations" name="q" type="search" value={textParam(search.q)} />
        <label>Conversation status<select name="status" defaultValue={status}>
          <option value="">All statuses</option>
          {["open", "awaiting_response", "responded"].map((item) => <option key={item} value={item}>{labelOutreach(item)}</option>)}
        </select></label>
        <button className="button" type="submit">Apply filters</button>
      </form>
      <Panel title="Conversation inbox">
        {visible.length ? <ul className="agency-list outreach-inbox">{visible.map(({ conversation, creator, campaign, latestMessage, pendingCount }) =>
          <li key={conversation.id}>
            <Link href={base + "/outreach/" + conversation.id} className="outreach-row">
              <span><strong>{creator.name}</strong><small>{campaign.name}</small></span>
              <span className="outreach-preview">{latestMessage?.subject || latestMessage?.body || "No messages yet"}</span>
              <StatusChip>{labelOutreach(conversation.status)}</StatusChip>
              {pendingCount > 0 && <StatusChip>{pendingCount + " pending approval"}</StatusChip>}
              <small>{latestMessage ? nowText(latestMessage.created_at) : "No messages"}</small>
            </Link>
          </li>)}</ul> : <p className="muted">No conversations match these filters. Create a manual draft for a campaign’s shortlisted creator to start one.</p>}
      </Panel>
      <Panel title="CRM relationship stage">
        <p>Simulated sends move only Discovered or Shortlisted creators to Contacted. A recorded simulated reply moves only Contacted to Responded. Later stages are preserved; assignment and conversation states remain separate.</p>
      </Panel>
    </>}

    {view === "sequences" && <>
      {canWrite && <details className="panel outreach-compose">
        <summary>Create a manual outreach sequence</summary>
        {candidateOptions.length
          ? <SequenceComposer action={createOutreachSequence.bind(null, agencyId)} candidates={candidateOptions} />
          : <p className="muted">Add a creator to a campaign shortlist before creating a sequence.</p>}
      </details>}
      <Panel title="Sequence progress">
        {followUps.sequences.length ? <ul className="agency-list">{followUps.sequences.map((sequence) => {
          const conversation = sequenceConversation(sequence, followUps.conversations);
          const creatorName = conversation ? creatorNames.get(conversation.creator_id) : undefined;
          const campaignName = conversation ? campaignNames.get(conversation.campaign_id) : undefined;
          const sequenceMessages = followUps.messages.filter((message) => message.sequence_id === sequence.id);
          const sequenceSteps = followUps.steps.filter((step) => step.sequence_id === sequence.id);
          const sentCount = sequenceMessages.filter((message) => message.state === "simulated_sent").length;
          return <li className="outreach-sequence-row" key={sequence.id}>
            <span><strong>{creatorName ?? "Creator"} · {campaignName ?? "Campaign"}</strong>
              <small>Step {Math.min(sequence.current_step, sequenceSteps.length)} of {sequenceSteps.length} · {sentCount} simulated sends</small>
            </span>
            <StatusChip>{labelOutreach(sequence.status)}</StatusChip>
            {conversation && <Link className="button" href={base + "/outreach/" + conversation.id}>Open conversation</Link>}
            {canWrite && <div className="product-flex">
              {sequence.status === "active" && <SequenceControl agencyId={agencyId} sequenceId={sequence.id} action="pause" />}
              {sequence.status === "paused" && sequence.stop_reason === null && <SequenceControl agencyId={agencyId} sequenceId={sequence.id} action="resume" />}
              {["draft", "active", "paused"].includes(sequence.status) && <SequenceControl agencyId={agencyId} sequenceId={sequence.id} action="cancel" />}
            </div>}
          </li>;
        })}</ul> : <p className="muted">No sequences have been created.</p>}
      </Panel>
    </>}

    {view === "follow-ups" && <>
      <Panel title="Upcoming and due follow-ups">
        {followUps.queue.length ? <ul className="agency-list">{followUps.queue.map((item) =>
          <li key={item.sequence_id + item.sequence_step_id}>
            <span><strong>{creatorNames.get(item.creator_id) ?? "Creator"} · {campaignNames.get(item.campaign_id) ?? "Campaign"}</strong>
              <small>{item.subject} · {item.timing === "due" ? "Due since" : "Due"} {nowText(item.due_at)}</small>
            </span>
            <StatusChip>{labelOutreach(item.timing)}</StatusChip>
            <Link className="button" href={base + "/outreach/" + item.conversation_id}>Review conversation</Link>
            {canWrite && item.timing === "due" && <OutreachActionForm action={createDueOutreachFollowUp.bind(null, agencyId)}
              submit="Create follow-up draft" pendingLabel="Creating…">
              <input type="hidden" name="sequence_id" value={item.sequence_id} />
            </OutreachActionForm>}
          </li>)}</ul> : <p className="muted">No upcoming follow-ups. Dates are derived from simulated-send timestamps and saved intervals.</p>}
      </Panel>
      <Panel title="Paused sequences">
        <SequenceStatusList status="paused" data={followUps} agencyId={agencyId} canWrite={canWrite} base={base} />
      </Panel>
      <Panel title="Completed and stopped sequences">
        <SequenceStatusList status="finished" data={followUps} agencyId={agencyId} canWrite={false} base={base} />
      </Panel>
    </>}
  </AgencyFrame>;
}

function SequenceControl({ agencyId, sequenceId, action }: { agencyId: string; sequenceId: string; action: "pause" | "resume" | "cancel" }) {
  const names = { pause: "Pause", resume: "Resume", cancel: "Cancel" };
  return <OutreachActionForm action={manageOutreachSequence.bind(null, agencyId)}
    submit={names[action]} pendingLabel={names[action] + "…"} className="outreach-inline-form">
    <input type="hidden" name="sequence_id" value={sequenceId} />
    <input type="hidden" name="action" value={action} />
  </OutreachActionForm>;
}

function SequenceStatusList({ status, data, agencyId, canWrite, base }: {
  status: "paused" | "finished";
  data: Awaited<ReturnType<typeof getFollowUpManager>>;
  agencyId: string;
  canWrite: boolean;
  base: string;
}) {
  const rows = data.sequences.filter((sequence) => status === "paused"
    ? sequence.status === "paused"
    : ["completed", "stopped", "cancelled"].includes(sequence.status));
  if (!rows.length) return <p className="muted">No {status === "paused" ? "paused" : "completed or stopped"} sequences.</p>;
  return <ul className="agency-list">{rows.map((sequence) => {
    const conversation = sequenceConversation(sequence, data.conversations);
    const creator = conversation && data.creators.find((item) => item.id === conversation.creator_id);
    return <li key={sequence.id}>
      <span>{creator?.name ?? "Creator"} · Step {sequence.current_step}</span>
      <StatusChip>{labelOutreach(sequence.status)}</StatusChip>
      {conversation && <Link className="button" href={base + "/outreach/" + conversation.id}>Open conversation</Link>}
      {canWrite && sequence.status === "paused" && sequence.stop_reason === null
        && <SequenceControl agencyId={agencyId} sequenceId={sequence.id} action="resume" />}
    </li>;
  })}</ul>;
}

export async function OutreachConversationPage({ agencyId, conversationId }: { agencyId: string; conversationId: string }) {
  const [scope, data] = await Promise.all([
    getOperationsScope(agencyId),
    getOutreachConversation(agencyId, conversationId),
  ]);
  const base = rootPath(agencyId);
  const approvalsByMessage = new Map<string, typeof data.approvals>();
  for (const approval of data.approvals) {
    const existing = approvalsByMessage.get(approval.message_id) ?? [];
    existing.push(approval);
    approvalsByMessage.set(approval.message_id, existing);
  }
  const hasReply = data.messages.some((message) => message.direction === "inbound");
  return <AgencyFrame agencyId={agencyId} module="outreach">
    <AgencyHeading title={data.creator.name}>
      <Link className="button" href={base + "/outreach"}>Outreach inbox</Link>
    </AgencyHeading>
    <Panel title="Conversation context">
      <p><strong>Campaign:</strong> {data.campaign.name} · <strong>Relationship:</strong> {label(data.creator.status)} · <strong>Campaign assignment:</strong> {label(data.assignment.status)}</p>
      <p><strong>Email:</strong> {data.creator.email ?? "Not recorded"} · <strong>Creator handles:</strong> CRM context is shown in draft creation.</p>
      <StatusChip>{labelOutreach(data.conversation.status)}</StatusChip>
    </Panel>
    <Panel title="Message history">
      {data.messages.length ? <ol className="outreach-thread">{data.messages.map((message) => <li className={message.direction === "outbound" ? "outgoing" : "incoming"} key={message.id}>
        <div className="outreach-bubble">
          {(() => {
            const linkedSequence = message.sequence_id && data.sequences.find((sequence) => sequence.id === message.sequence_id);
            const sendAllowed = !linkedSequence || ["draft", "active"].includes(linkedSequence.status);
            return <>
          <p><strong>{message.direction === "outbound" ? "Agency · " + labelOutreach(message.state) : "Simulated creator reply"}</strong></p>
          {message.subject && <h3>{message.subject}</h3>}
          <p className="agency-pre">{message.body}</p>
          {message.sent_at && <small>Simulated at {new Date(message.sent_at).toLocaleString("en", { timeZone: "UTC" })} UTC · no external message sent</small>}
          {scope.canWrite && message.direction === "outbound" && <>
            {["draft", "pending_approval", "rejected"].includes(message.state) && <details>
              <summary>{message.state === "rejected" ? "Revise rejected draft" : "Edit manual draft"}</summary>
              {message.state === "rejected" && <p className="muted">
                This rejected revision cannot be sent. Saving changes creates a new draft revision; its rejection remains in the approval history.
              </p>}
              <OutreachActionForm action={editOutreachDraft.bind(null, agencyId)} submit="Save draft edits" pendingLabel="Saving…">
                <input type="hidden" name="message_id" value={message.id} />
                <input type="hidden" name="expected_version" value={message.version} />
                <Field label="Subject" name="subject" value={message.subject} maxLength={200} required />
                <TextArea label="Message" name="body" value={message.body} max={10000} />
              </OutreachActionForm>
            </details>}
            {message.state === "draft" && <OutreachActionForm action={requestOutreachApproval.bind(null, agencyId)}
              submit="Request approval" pendingLabel="Submitting…">
              <input type="hidden" name="message_id" value={message.id} />
              <input type="hidden" name="expected_version" value={message.version} />
            </OutreachActionForm>}
            {message.state === "approved" && sendAllowed && <OutreachActionForm action={simulateOutreachSend.bind(null, agencyId)}
              submit="Record simulated send" pendingLabel="Recording…">
              <input type="hidden" name="message_id" value={message.id} />
              <input type="hidden" name="expected_version" value={message.version} />
            </OutreachActionForm>}
            {message.state === "approved" && !sendAllowed && <p className="muted">This sequence is {labelOutreach(linkedSequence.status)}; the approved message cannot be sent.</p>}
          </>}
          {approvalsByMessage.get(message.id)?.map((approval) => <small key={approval.id}>
            {labelOutreach(approval.decision)} by {approval.actor_id.slice(0, 8)} · {new Date(approval.decided_at).toLocaleString("en", { timeZone: "UTC" })} UTC
            {approval.reason ? " · " + approval.reason : ""}
          </small>)}
            </>;
          })()}
        </div>
      </li>)}</ol> : <p className="muted">No messages in this conversation yet.</p>}
      {scope.canWrite && !hasReply && data.messages.some((message) => message.state === "simulated_sent") && <details>
        <summary>Record a simulated creator reply</summary>
        <OutreachActionForm action={recordSimulatedOutreachReply.bind(null, agencyId)} submit="Record simulated reply" pendingLabel="Recording…">
          <input type="hidden" name="conversation_id" value={data.conversation.id} />
          <TextArea label="Simulated reply" name="body" max={10000} />
        </OutreachActionForm>
        <p className="muted">Recording a reply stops active or paused follow-up sequences and applies only the documented CRM transition.</p>
      </details>}
    </Panel>
    <Panel title="Sequence progress">
      {data.sequences.length ? data.sequences.map((sequence) => {
        const steps = data.steps.filter((step) => step.sequence_id === sequence.id);
        const sent = data.messages.filter((message) => message.sequence_id === sequence.id && message.state === "simulated_sent").length;
        return <div className="agency-record" key={sequence.id}>
          <p><StatusChip>{labelOutreach(sequence.status)}</StatusChip> Step {Math.min(sequence.current_step, steps.length)} of {steps.length} · {sent} simulated sends</p>
          <ol>{steps.map((step) => <li key={step.id}>{step.ordinal === 1 ? "Initial message" : "Follow-up after " + step.after_days + " days"}: {step.subject}</li>)}</ol>
          {scope.canWrite && <div className="product-flex">
            {sequence.status === "active" && <SequenceControl agencyId={agencyId} sequenceId={sequence.id} action="pause" />}
            {sequence.status === "paused" && sequence.stop_reason === null && <SequenceControl agencyId={agencyId} sequenceId={sequence.id} action="resume" />}
            {["draft", "active", "paused"].includes(sequence.status) && <SequenceControl agencyId={agencyId} sequenceId={sequence.id} action="cancel" />}
          </div>}
        </div>;
      }) : <p className="muted">No outreach sequence is associated with this conversation.</p>}
    </Panel>
    <Panel title="Campaign activity">
      <ActivityList items={data.activity} actor={scope.user.id} timezone={scope.agency.timezone} />
    </Panel>
  </AgencyFrame>;
}

export async function OutreachApprovalsPage({ agencyId }: { agencyId: string }) {
  const [{ canWrite }, approvals] = await Promise.all([
    getOperationsScope(agencyId),
    listPendingOutreachApprovals(agencyId),
  ]);
  const base = rootPath(agencyId);
  return <AgencyFrame agencyId={agencyId} module="approvals">
    <AgencyHeading title="Approval centre">
      <Link className="button" href={base + "/outreach"}>Outreach inbox</Link>
    </AgencyHeading>
    <Panel title="Pending message approvals">
      {approvals.length ? <ul className="agency-list outreach-approval-list">{approvals.map(({ message, conversation, creator, campaign }) =>
        <li key={message.id}>
          <div className="outreach-approval-copy">
            <h3>{message.subject}</h3>
            <p>{creator.name} · {campaign.name}</p>
            <p className="agency-pre">{message.body}</p>
            <Link href={base + "/outreach/" + conversation.id}>Open message and edit before re-requesting approval</Link>
          </div>
          {canWrite ? <div className="outreach-approval-actions">
            <OutreachActionForm action={decideOutreachMessage.bind(null, agencyId)} submit="Approve message" pendingLabel="Approving…">
              <input type="hidden" name="message_id" value={message.id} />
              <input type="hidden" name="expected_version" value={message.version} />
              <input type="hidden" name="decision" value="approved" />
            </OutreachActionForm>
            <OutreachActionForm action={decideOutreachMessage.bind(null, agencyId)} submit="Reject message" pendingLabel="Rejecting…">
              <input type="hidden" name="message_id" value={message.id} />
              <input type="hidden" name="expected_version" value={message.version} />
              <input type="hidden" name="decision" value="rejected" />
              <label>Rejection reason<textarea name="reason" maxLength={2000} required rows={2} /></label>
            </OutreachActionForm>
          </div> : <p className="muted">Approval decisions require owner, admin, or manager access.</p>}
        </li>)}</ul> : <p className="muted">No messages are waiting for approval.</p>}
    </Panel>
    <Panel title="Approval rules">
      <p>Approval binds to the exact saved subject, body, and version. Editing a pending draft withdraws its request. A rejected revision cannot be sent; edit it to create a new draft and request fresh approval. Approval never sends a message.</p>
    </Panel>
  </AgencyFrame>;
}

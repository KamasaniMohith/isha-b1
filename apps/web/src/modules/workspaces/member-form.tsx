"use client";

import { useActionState } from "react";
import { FormFeedback, SubmitButton } from "@/components/form-feedback";
import { updateMember } from "./actions";

export function MemberForm({ agencyId, isOwner }: { agencyId: string; isOwner: boolean }) {
  const [state, action] = useActionState(updateMember.bind(null, agencyId), {});
  return (
    <form action={action} className="stack">
      <FormFeedback state={state} />
      <div className="field">
        <label htmlFor="account-id">Account ID</label>
        <input id="account-id" name="accountId" defaultValue={state.value} minLength={36} maxLength={36}
          aria-describedby="account-help" autoComplete="off" spellCheck={false} required />
        <p id="account-help" className="field-help">Ask the member for the ID in their ISHA-B1 account menu.</p>
      </div>
      <div className="field">
        <label htmlFor="role">Workspace role</label>
        <select id="role" name="role" defaultValue="viewer">
          <option value="viewer">Viewer</option>
          <option value="manager">Manager</option>
          {isOwner && <option value="admin">Admin</option>}
        </select>
      </div>
      {isOwner && (
        <label className="check-field"><input type="checkbox" name="financeAccess" /> Grant finance permission</label>
      )}
      <SubmitButton pendingLabel="Saving membership…">Save membership</SubmitButton>
    </form>
  );
}

export function RevokeMember({ agencyId, accountId }: { agencyId: string; accountId: string }) {
  const [state, action] = useActionState(updateMember.bind(null, agencyId), {});
  return (
    <form action={action} className="revoke-form">
      <input type="hidden" name="accountId" value={accountId} />
      <input type="hidden" name="intent" value="revoke" />
      <FormFeedback state={state} />
      <SubmitButton pendingLabel="Revoking…" secondary>Revoke access</SubmitButton>
    </form>
  );
}

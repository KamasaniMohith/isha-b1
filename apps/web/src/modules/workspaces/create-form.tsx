"use client";

import { useActionState } from "react";
import { FormFeedback, SubmitButton } from "@/components/form-feedback";
import { createWorkspace } from "./actions";

export function CreateWorkspaceForm({ requestId }: { requestId: string }) {
  const [state, action] = useActionState(createWorkspace, {});

  return (
    <form action={action} className="stack">
      <input type="hidden" name="requestId" value={requestId} />
      <FormFeedback state={state} />
      <div className="field">
        <label htmlFor="name">Workspace name</label>
        <input id="name" name="name" autoComplete="organization" maxLength={100} minLength={2}
          placeholder="Your agency name" defaultValue={state.value} required />
      </div>
      <SubmitButton pendingLabel="Creating workspace…">Create workspace</SubmitButton>
    </form>
  );
}

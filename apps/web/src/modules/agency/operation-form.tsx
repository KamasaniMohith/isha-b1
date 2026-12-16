"use client";

import { startTransition, useActionState, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { FormFeedback } from "@/components/form-feedback";
import type { FormState } from "@/components/form-feedback";

export function OperationForm({ action, children, submit, compact = false }: {
  action: (previous: FormState, form: FormData) => Promise<FormState>;
  children: ReactNode;
  submit: string;
  compact?: boolean;
}) {
  const [state, dispatch, pending] = useActionState(action, {});
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    startTransition(() => dispatch(values));
  }
  return (
    <form onSubmit={save} className={compact ? "agency-form compact" : "agency-form"}>
      <FormFeedback state={state} />
      <fieldset disabled={pending}>
        {children}
        <div><button className="button primary" type="submit">{pending ? "Saving…" : submit}</button></div>
      </fieldset>
    </form>
  );
}

export function DeliveryFields({ stages }: { stages: readonly (readonly [string, string])[] }) {
  const [stage, setStage] = useState(stages[0]?.[0] ?? "");
  const link = stage === "submitted" || stage === "published";
  return (
    <>
      <label>Action<select name="stage" aria-label="Action" value={stage} onChange={(event) => setStage(event.target.value)}>
        {stages.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
      </select></label>
      {link && <label>{stage === "published" ? "Publication URL" : "Submission URL"}<input name="url" type="url" maxLength={2048} required /></label>}
      {link && <label>{stage === "published" ? "Publication date" : "Submission date"}<input name="occurred_on" type="date" /></label>}
      <label>{stage === "revision_requested" ? "Revision requested" : "Notes"}<textarea name="notes" maxLength={8000} required={stage === "revision_requested"} /></label>
      <label>Evidence description<input name="evidence_label" maxLength={200} /></label>
      <label>Evidence URL<input name="evidence_url" type="url" maxLength={2048} /></label>
    </>
  );
}

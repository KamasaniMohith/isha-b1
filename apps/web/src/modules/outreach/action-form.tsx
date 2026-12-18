"use client";

import { useActionState } from "react";
import type { ReactNode } from "react";
import { FormFeedback } from "@/components/form-feedback";
import type { FormState } from "@/components/form-feedback";

export function OutreachActionForm({ action, submit, pendingLabel, children, className }: {
  action: (previous: FormState, form: FormData) => Promise<FormState>;
  submit: string;
  pendingLabel: string;
  children: ReactNode;
  className?: string;
}) {
  const [state, dispatch, pending] = useActionState(action, {});
  return <form action={dispatch} className={className ?? "agency-form"}>
    <FormFeedback state={state} />
    <fieldset disabled={pending}>
      {children}
      <button className="button primary" type="submit">{pending ? pendingLabel : submit}</button>
    </fieldset>
  </form>;
}

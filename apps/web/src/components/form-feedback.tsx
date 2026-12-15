"use client";

import { useFormStatus } from "react-dom";

export type FormState = { error?: string; message?: string; value?: string };

export function FormFeedback({ state }: { state: FormState }) {
  return (
    <>
      {state.error && <p className="notice error-notice" role="alert">{state.error}</p>}
      {state.message && <p className="notice" role="status">{state.message}</p>}
    </>
  );
}

export function SubmitButton({
  children,
  pendingLabel,
  secondary = false,
}: {
  children: React.ReactNode;
  pendingLabel: string;
  secondary?: boolean;
}) {
  const { pending } = useFormStatus();
  return (
    <button className={secondary ? "button secondary" : "button primary"} type="submit" disabled={pending}>
      {pending ? pendingLabel : children}
    </button>
  );
}

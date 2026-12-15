"use client";

import { useActionState } from "react";
import { FormFeedback, SubmitButton } from "@/components/form-feedback";
import { register, signIn } from "./actions";

export function AuthForm({ mode, disabled }: { mode: "login" | "register"; disabled: boolean }) {
  const registration = mode === "register";
  const [state, action] = useActionState(registration ? register : signIn, {});

  return (
    <form action={action} className="stack">
      <FormFeedback state={state} />
      <fieldset disabled={disabled} className="stack">
        <div className="field">
          <label htmlFor="email">Email address</label>
          <input id="email" name="email" type="email" inputMode="email" autoComplete="username"
            placeholder="you@agency.com" defaultValue={state.value} maxLength={254} required />
        </div>
        <div className="field">
          <label htmlFor="password">Password</label>
          <input id="password" name="password" type="password"
            autoComplete={registration ? "new-password" : "current-password"}
            minLength={registration ? 12 : undefined} maxLength={256}
            aria-describedby={registration ? "password-help" : undefined} required />
          {registration && <p id="password-help" className="field-help">Use 12 characters or more.</p>}
        </div>
        <SubmitButton pendingLabel={registration ? "Creating account…" : "Signing in…"}>
          {registration ? "Create account" : "Sign in"}
        </SubmitButton>
      </fieldset>
    </form>
  );
}

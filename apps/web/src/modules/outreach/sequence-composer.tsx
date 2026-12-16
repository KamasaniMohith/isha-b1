"use client";

import { useState } from "react";
import type { FormState } from "@/components/form-feedback";
import { OutreachActionForm } from "./action-form";

type CandidateOption = { value: string; label: string };

export function SequenceComposer({ action, candidates }: {
  action: (previous: FormState, form: FormData) => Promise<FormState>;
  candidates: CandidateOption[];
}) {
  const [followUps, setFollowUps] = useState(1);
  return <OutreachActionForm action={action} submit="Save sequence and initial draft" pendingLabel="Saving sequence…">
    <label>Assigned creator and campaign
      <select name="candidate" required defaultValue="">
        <option value="" disabled>Select a campaign creator</option>
        {candidates.map((candidate) => <option key={candidate.value} value={candidate.value}>{candidate.label}</option>)}
      </select>
    </label>
    <input type="hidden" name="follow_up_count" value={followUps} />
    <label>Initial subject<input name="initial_subject" maxLength={200} required /></label>
    <label>Initial message<textarea name="initial_body" maxLength={10000} rows={4} required /></label>
    {Array.from({ length: followUps }, (_, index) => {
      const step = index + 1;
      return <fieldset className="outreach-step" key={step}>
        <legend>Follow-up {step}</legend>
        <label>Follow-up {step} interval (days)<input name={"follow_up_days_" + step} type="number" min={1} max={365} defaultValue={3} required /></label>
        <label>Follow-up {step} subject<input name={"follow_up_subject_" + step} maxLength={200} required /></label>
        <label>Follow-up {step} message<textarea name={"follow_up_body_" + step} maxLength={10000} rows={3} required /></label>
        <button className="button secondary" type="button" onClick={() => setFollowUps((count) => Math.max(0, count - 1))}>
          Remove follow-up {step}
        </button>
      </fieldset>;
    })}
    {followUps < 9 && <button className="button secondary" type="button" onClick={() => setFollowUps((count) => count + 1)}>
      Add follow-up step
    </button>}
    <p className="muted">Steps are saved for manual review. Every message requires approval and a separate simulated send.</p>
  </OutreachActionForm>;
}

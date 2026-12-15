"use client";

import { useId, useState } from "react";
import { ProductIcon } from "@/components/product-icon";
import { suggestedCommands } from "./presentation";
import type { CampaignContext } from "./presentation";

export function Composer({ compact, preview, campaigns = [], context, onContext }: {
  compact?: boolean;
  preview?: boolean;
  campaigns?: readonly CampaignContext[];
  context?: string;
  onContext?: (value: string) => void;
}) {
  const [objective, setObjective] = useState("");
  const [localContext, setLocalContext] = useState("all");
  const hintId = useId();
  const selectable = campaigns.length > 0;

  const contextPicker = (
    <select aria-label="Campaign context" value={context ?? localContext} disabled={!selectable}
      onChange={(event) => (onContext ?? setLocalContext)(event.target.value)}>
      <option value="all">{compact ? "All campaigns" : "Context: All campaigns"}</option>
      {campaigns.map((campaign) => <option key={campaign.id} value={campaign.id}>{compact ? campaign.label : campaign.title}</option>)}
    </select>
  );
  const delegate = (
    <button type="button" className={`button primary ${preview ? "preview-action" : ""}`} disabled
      aria-describedby={hintId}>{!compact && <ProductIcon name="send" size={13} />}Delegate</button>
  );
  return (
    <div className={`composer ${compact ? "composer-compact" : ""} ${preview ? "composer-preview" : ""}`}>
      {compact ? (
        <div className="delegate-row">
          <input aria-label="Delegate an objective" placeholder={preview ? "Delegate an objective to the workforce…" : "Delegate an objective…"}
            value={objective} onChange={(event) => setObjective(event.target.value)} />
          {contextPicker}{delegate}
        </div>
      ) : (
        <>
          <textarea rows={2} aria-label="Objective" placeholder="What should the workforce accomplish?"
            value={objective} onChange={(event) => setObjective(event.target.value)} />
          <div className="composer-controls">
            {contextPicker}
            <button type="button" className={`button ${preview ? "preview-action" : ""}`} disabled aria-describedby={hintId}>
              <ProductIcon name="clip" size={13} />{preview ? "Attach (simulated)" : "Attach"}
            </button>
            <span className="composer-spacer" />{delegate}
          </div>
        </>
      )}
      <div className="suggestions" aria-label="Suggested commands">
        {suggestedCommands.map(([label, prompt]) => (
          <button type="button" className="chip" key={label} onClick={() => setObjective(prompt)}>{label}</button>
        ))}
      </div>
      <p id={hintId} className={preview || compact ? "sr-only" : "composer-note muted"}>
        {preview ? "Sample interface. Execution and attachments are unavailable." : "Live AI execution and attachments are not connected yet."}
      </p>
    </div>
  );
}

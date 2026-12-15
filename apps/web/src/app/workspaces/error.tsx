"use client";

export default function WorkspaceError({ reset }: { reset: () => void }) {
  return (
    <main id="main" className="standalone">
      <h1>Workspace unavailable</h1>
      <p>Refresh the workspace or sign in again if your session has expired.</p>
      <button type="button" className="button primary" onClick={reset}>Retry</button>
    </main>
  );
}

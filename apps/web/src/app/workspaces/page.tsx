import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import Link from "next/link";
import { AppShell } from "@/components/app-shell";
import { workspaceHref } from "@/components/workspace-navigation";
import { requireSession } from "@/modules/auth/session";
import { CreateWorkspaceForm } from "@/modules/workspaces/create-form";
import { getWorkspaces } from "@/modules/workspaces/queries";

export const metadata: Metadata = { title: "Workspaces" };

export default async function WorkspacesPage({ searchParams }: PageProps<"/workspaces">) {
  const [{ user }, workspaces, { notice }] = await Promise.all([requireSession(), getWorkspaces(), searchParams]);

  return (
    <AppShell user={user} workspaces={workspaces} page="workspaces">
      <div className="operations-stack">
        <div className="section-heading"><h1>Your workspaces</h1>
          <p>{workspaces.length ? "Open an existing agency workspace or create a new one." : "Create a workspace for your agency to get started."}</p>
        </div>
        {notice === "signout" && <p className="notice error-notice" role="alert">Sign-out could not be completed. Try again from the account menu.</p>}
        <div className={workspaces.length ? "workspace-grid" : "narrow-content"}>
          {workspaces.length > 0 && (
            <section className="panel" aria-labelledby="available-workspaces">
              <h2 id="available-workspaces">Workspaces you can access</h2>
              <ul className="row-list">
                {workspaces.map((workspace) => (
                  <li key={workspace.id}><Link href={workspaceHref(workspace.id, "overview")} prefetch={false}>{workspace.name}</Link></li>
                ))}
              </ul>
            </section>
          )}
          <section className="panel stack" aria-labelledby="create-workspace">
            <h2 id="create-workspace">Create a workspace</h2>
            <CreateWorkspaceForm requestId={randomUUID()} />
          </section>
        </div>
      </div>
    </AppShell>
  );
}

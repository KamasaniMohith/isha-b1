import type { Metadata } from "next";
import Link from "next/link";
import { AppShell } from "@/components/app-shell";
import { getWorkspace, getWorkspaces } from "@/modules/workspaces/queries";
import { canManageTeam } from "@/modules/workspaces/validation";

export const metadata: Metadata = { title: "Workspace overview" };

export default async function WorkspaceOverview({ params }: PageProps<"/workspaces/[agencyId]">) {
  const { agencyId } = await params;
  const [{ agency, membership, user }, workspaces] = await Promise.all([getWorkspace(agencyId), getWorkspaces()]);

  return (
    <AppShell user={user} workspaces={workspaces} selected={{ ...agency, role: membership.role }} page="overview">
      <div className="section-heading">
        <h1>{agency.name}</h1>
        <p>Workspace overview</p>
      </div>
      <section className="panel narrow-content stack" aria-labelledby="membership-heading">
        <h2 id="membership-heading">Your workspace access</h2>
        <dl className="definition-list">
          <div><dt>Role</dt><dd className="capitalize">{membership.role}</dd></div>
          <div><dt>Timezone</dt><dd>{agency.timezone}</dd></div>
          <div><dt>Finance permission</dt><dd>{membership.finance_access ? "Granted" : "Restricted"}</dd></div>
        </dl>
        {canManageTeam(membership.role) && <Link className="button primary" href={`/workspaces/${agencyId}/team`}>Manage team</Link>}
      </section>
    </AppShell>
  );
}

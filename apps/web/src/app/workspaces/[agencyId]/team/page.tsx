import type { Metadata } from "next";
import { AppShell } from "@/components/app-shell";
import { MemberForm, RevokeMember } from "@/modules/workspaces/member-form";
import { getTeam, getWorkspaces } from "@/modules/workspaces/queries";
import { canChangeMember } from "@/modules/workspaces/validation";

export const metadata: Metadata = { title: "Team" };

export default async function TeamPage({ params }: PageProps<"/workspaces/[agencyId]/team">) {
  const { agencyId } = await params;
  const [{ agency, membership, user, members }, workspaces] = await Promise.all([getTeam(agencyId), getWorkspaces()]);

  return (
    <AppShell user={user} workspaces={workspaces} selected={{ ...agency, role: membership.role }} page="team">
      <div className="operations-stack">
        <div className="section-heading">
          <h1>Team</h1>
          <p>Manage access to {agency.name}.</p>
        </div>
        <div className="workspace-grid">
          <section className="panel" aria-labelledby="team-members">
            <h2 id="team-members">Active members</h2>
            <ul className="row-list">
              {members.map((member) => (
                <li className="member-row" key={member.user_id}>
                  <div>
                    <strong>{member.user_id === user.id ? "Your account" : "Team member"}</strong>
                    <p className="muted"><span className="capitalize">{member.role}</span>
                      {member.finance_access && " · Finance access"}
                    </p>
                    <details><summary>Account ID</summary><code>{member.user_id}</code></details>
                  </div>
                  {member.user_id !== user.id && canChangeMember(membership.role, member.role, member.finance_access)
                    && <RevokeMember agencyId={agencyId} accountId={member.user_id} />}
                </li>
              ))}
            </ul>
          </section>
          <section className="panel stack" aria-labelledby="save-membership">
            <h2 id="save-membership">Add or update a member</h2>
            <MemberForm agencyId={agencyId} isOwner={membership.role === "owner"} />
          </section>
        </div>
      </div>
    </AppShell>
  );
}

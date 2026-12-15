import type { Metadata } from "next";
import { AppShell } from "@/components/app-shell";
import { workspaceHref } from "@/components/workspace-navigation";
import { OperationsOverview } from "@/modules/operations/overview";
import { getWorkspace, getWorkspaces } from "@/modules/workspaces/queries";

export const metadata: Metadata = { title: "Workspace overview" };

export default async function WorkspaceOverview({ params }: PageProps<"/workspaces/[agencyId]">) {
  const { agencyId } = await params;
  const [{ agency, membership, user }, workspaces] = await Promise.all([getWorkspace(agencyId), getWorkspaces()]);
  return (
    <AppShell user={user} workspaces={workspaces} selected={{ ...agency, role: membership.role }} page="overview">
      <OperationsOverview name={agency.name} commandHref={workspaceHref(agency.id, "command")} />
    </AppShell>
  );
}

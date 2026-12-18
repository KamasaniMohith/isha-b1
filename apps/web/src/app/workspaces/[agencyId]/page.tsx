import type { Metadata } from "next";
import { AppShell } from "@/components/app-shell";
import { workspaceHref } from "@/components/workspace-navigation";
import { OperationsOverview } from "@/modules/operations/overview";
import { getOperationsMetrics } from "@/modules/agency/queries";
import { label } from "@/modules/agency/model";
import { getWorkspace, getWorkspaces } from "@/modules/workspaces/queries";

export const metadata: Metadata = { title: "Workspace overview" };

export default async function WorkspaceOverview({ params }: PageProps<"/workspaces/[agencyId]">) {
  const { agencyId } = await params;
  const [{ agency, membership, user }, workspaces, { metrics, activity, campaigns }] = await Promise.all([
    getWorkspace(agencyId), getWorkspaces(), getOperationsMetrics(agencyId),
  ]);
  return (
    <AppShell user={user} workspaces={workspaces} selected={{ ...agency, role: membership.role }} page="overview">
      <OperationsOverview name={agency.name} commandHref={workspaceHref(agency.id, "command")} live={{
        metrics,
        campaignHref: workspaceHref(agency.id, "campaigns"),
        contexts: campaigns.map((campaign) => ({ id: campaign.id, label: campaign.name, title: campaign.name, summary: label(campaign.status) })),
        activity: activity.map((item) => ({ ...item, date: new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short",
          timeZone: agency.timezone }).format(new Date(item.created_at)) })),
      }} />
    </AppShell>
  );
}

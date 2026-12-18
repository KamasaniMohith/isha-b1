import type { Metadata } from "next";
import { AppShell } from "@/components/app-shell";
import { CommandCenter } from "@/modules/operations/command-center";
import { getCampaignContext } from "@/modules/agency/queries";
import { label } from "@/modules/agency/model";
import { getWorkspace, getWorkspaces } from "@/modules/workspaces/queries";

export const metadata: Metadata = { title: "Command Center" };

export default async function CommandCenterPage({ params, searchParams }: PageProps<"/workspaces/[agencyId]/command-center">) {
  const [{ agencyId }, query] = await Promise.all([params, searchParams]);
  const [{ agency, membership, user }, workspaces, campaigns] = await Promise.all([
    getWorkspace(agencyId), getWorkspaces(), getCampaignContext(agencyId),
  ]);
  const initial = campaigns.find((item) => item.id === query.campaign)?.id;
  const contexts = campaigns.map((item) => ({ id: item.id, label: item.name, title: item.name, summary: label(item.status) }));
  return (
    <AppShell user={user} workspaces={workspaces} selected={{ ...agency, role: membership.role }} page="command">
      <CommandCenter key={String(query.tab) + String(initial)} history={query.tab === "history"} campaigns={contexts} initialCampaign={initial} />
    </AppShell>
  );
}

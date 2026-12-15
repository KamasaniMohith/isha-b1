import type { Metadata } from "next";
import { AppShell } from "@/components/app-shell";
import { CommandCenter } from "@/modules/operations/command-center";
import { getWorkspace, getWorkspaces } from "@/modules/workspaces/queries";

export const metadata: Metadata = { title: "Command Center" };

export default async function CommandCenterPage({ params, searchParams }: PageProps<"/workspaces/[agencyId]/command-center">) {
  const [{ agencyId }, query] = await Promise.all([params, searchParams]);
  const [{ agency, membership, user }, workspaces] = await Promise.all([getWorkspace(agencyId), getWorkspaces()]);
  return (
    <AppShell user={user} workspaces={workspaces} selected={{ ...agency, role: membership.role }} page="command">
      <CommandCenter key={query.tab === "history" ? "history" : "context"} history={query.tab === "history"} />
    </AppShell>
  );
}

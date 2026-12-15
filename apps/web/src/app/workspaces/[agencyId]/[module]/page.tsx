import { notFound } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { forthcomingModules, isForthcoming, navigationItems } from "@/components/workspace-navigation";
import { getWorkspace, getWorkspaces } from "@/modules/workspaces/queries";

export default async function PlannedModule({ params }: PageProps<"/workspaces/[agencyId]/[module]">) {
  const { agencyId, module: key } = await params;
  const [{ agency, membership, user }, workspaces] = await Promise.all([getWorkspace(agencyId), getWorkspaces()]);
  if (!isForthcoming(key)) notFound();
  const item = navigationItems.find(([route]) => route === key);
  if (!item) notFound();

  return (
    <AppShell user={user} workspaces={workspaces} selected={{ ...agency, role: membership.role }} page={key}>
      <div className="operations-stack">
        <h1>{item[1]}</h1>
        <section className="panel narrow-content">
          <strong>Not available yet</strong>
          <p className="muted">{forthcomingModules[key]}</p>
        </section>
      </div>
    </AppShell>
  );
}

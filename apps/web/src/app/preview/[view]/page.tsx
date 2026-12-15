import { notFound } from "next/navigation";
import { ProductShell } from "@/components/product-shell";
import { CommandCenter } from "@/modules/operations/command-center";
import { OperationsOverview } from "@/modules/operations/overview";

export default async function PreviewPage({ params, searchParams }: PageProps<"/preview/[view]">) {
  if (process.env.NODE_ENV === "development") {
    const [{ view }, query] = await Promise.all([params, searchParams]);
    if (view !== "overview" && view !== "command-center") notFound();

    const { executionSamples, notificationSamples, overviewSample } = await import("@/modules/operations/preview-fixtures");
    const previewWorkspace = { id: "preview", name: "Bloom Media", role: "owner", timezone: "Europe/London" } as const;
    const initialCampaign = overviewSample.campaigns.find((campaign) => campaign.id === query.campaign)?.id;
    return (
      <ProductShell account={{ label: "Amara Mensah", initials: "AM" }} workspaces={[]}
        selected={previewWorkspace} page={view === "overview" ? "overview" : "command"}
        preview={{ pending: overviewSample.approvals.length, notifications: notificationSamples }}>
        {view === "overview" ? <OperationsOverview name={previewWorkspace.name} sample={overviewSample} commandHref="/preview/command-center" /> :
          <CommandCenter preview campaigns={overviewSample.campaigns} runs={executionSamples}
            pending={overviewSample.approvals.length} history={query.tab === "history"} initialCampaign={initialCampaign} />}
      </ProductShell>
    );
  }
  notFound();
}

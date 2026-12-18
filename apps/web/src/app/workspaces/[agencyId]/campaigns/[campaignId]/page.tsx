import { CampaignDetail } from "@/modules/agency/campaign-detail";

export default async function Page({ params, searchParams }: PageProps<"/workspaces/[agencyId]/campaigns/[campaignId]">) {
  const { agencyId, campaignId } = await params;
  const query = await searchParams;
  return <CampaignDetail agencyId={agencyId} id={campaignId} tab={typeof query.tab === "string" ? query.tab : undefined} />;
}

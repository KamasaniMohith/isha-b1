import { CampaignDirectory } from "@/modules/agency/campaign-directory";

export default async function Page({ params, searchParams }: PageProps<"/workspaces/[agencyId]/campaigns">) {
  const { agencyId } = await params;
  return <CampaignDirectory agencyId={agencyId} search={await searchParams} />;
}

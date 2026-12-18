import { NewCampaign } from "@/modules/agency/campaign-directory";

export default async function Page({ params, searchParams }: PageProps<"/workspaces/[agencyId]/campaigns/new">) {
  const { agencyId } = await params;
  const query = await searchParams;
  return <NewCampaign agencyId={agencyId} initialClient={typeof query.client === "string" ? query.client : undefined} />;
}

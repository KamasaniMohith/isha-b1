import { CreatorPage } from "@/modules/agency/creator-directory";

export default async function Page({ params }: PageProps<"/workspaces/[agencyId]/creators/[creatorId]">) {
  const { agencyId, creatorId } = await params;
  return <CreatorPage agencyId={agencyId} id={creatorId} />;
}

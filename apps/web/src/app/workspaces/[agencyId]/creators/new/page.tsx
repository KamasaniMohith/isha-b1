import { CreatorPage } from "@/modules/agency/creator-directory";

export default async function Page({ params }: PageProps<"/workspaces/[agencyId]/creators/new">) {
  const { agencyId } = await params;
  return <CreatorPage agencyId={agencyId} />;
}

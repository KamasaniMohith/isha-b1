import { CreatorDirectory } from "@/modules/agency/creator-directory";

export default async function Page({ params, searchParams }: PageProps<"/workspaces/[agencyId]/creators">) {
  const { agencyId } = await params;
  return <CreatorDirectory agencyId={agencyId} search={await searchParams} />;
}

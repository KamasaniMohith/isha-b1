import { ClientPage } from "@/modules/agency/campaign-directory";

export default async function Page({ params }: PageProps<"/workspaces/[agencyId]/campaigns/clients/new">) {
  const { agencyId } = await params;
  return <ClientPage agencyId={agencyId} />;
}

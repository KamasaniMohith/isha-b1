import { ClientPage } from "@/modules/agency/campaign-directory";

export default async function Page({ params }: PageProps<"/workspaces/[agencyId]/campaigns/clients/[clientId]">) {
  const { agencyId, clientId } = await params;
  return <ClientPage agencyId={agencyId} id={clientId} />;
}

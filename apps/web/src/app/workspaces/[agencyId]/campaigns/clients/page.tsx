import { ClientDirectory } from "@/modules/agency/campaign-directory";

export default async function Page({ params }: PageProps<"/workspaces/[agencyId]/campaigns/clients">) {
  const { agencyId } = await params;
  return <ClientDirectory agencyId={agencyId} />;
}

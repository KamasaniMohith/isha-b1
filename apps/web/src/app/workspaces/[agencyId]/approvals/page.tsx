import { OutreachApprovalsPage } from "@/modules/outreach/pages";

export default async function Page({ params }: PageProps<"/workspaces/[agencyId]/approvals">) {
  const { agencyId } = await params;
  return <OutreachApprovalsPage agencyId={agencyId} />;
}

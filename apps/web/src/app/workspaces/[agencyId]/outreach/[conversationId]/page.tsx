import { OutreachConversationPage } from "@/modules/outreach/pages";

export default async function Page({ params }: PageProps<"/workspaces/[agencyId]/outreach/[conversationId]">) {
  const { agencyId, conversationId } = await params;
  return <OutreachConversationPage agencyId={agencyId} conversationId={conversationId} />;
}

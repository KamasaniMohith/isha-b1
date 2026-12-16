import { OutreachWorkspace } from "@/modules/outreach/pages";

export default async function Page({ params, searchParams }: PageProps<"/workspaces/[agencyId]/outreach">) {
  const [{ agencyId }, search] = await Promise.all([params, searchParams]);
  return <OutreachWorkspace agencyId={agencyId} search={search} />;
}

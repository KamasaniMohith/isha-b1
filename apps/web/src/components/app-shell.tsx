import type { User } from "@supabase/supabase-js";
import type { Role } from "@/lib/supabase/database";
import { ProductShell } from "./product-shell";
import type { NavigationKey } from "./workspace-navigation";

type Workspace = { id: string; name: string };

export function AppShell({ user, workspaces, selected, page, children }: {
  user: User;
  workspaces: Workspace[];
  selected?: Workspace & { role: Role; timezone: string };
  page: NavigationKey | "workspaces";
  children: React.ReactNode;
}) {
  return (
    <ProductShell account={{ id: user.id, label: user.email ?? "Your account" }}
      workspaces={workspaces} selected={selected} page={page}>
      {children}
    </ProductShell>
  );
}

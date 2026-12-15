import Link from "next/link";
import type { User } from "@supabase/supabase-js";
import { signOut } from "@/modules/auth/actions";
import type { Role } from "@/lib/supabase/database";
import { canManageTeam } from "@/modules/workspaces/validation";
import { Brand } from "./brand";
import { SubmitButton } from "./form-feedback";
import { ThemeToggle } from "./theme-toggle";

type Workspace = { id: string; name: string };

const futureModules = ["Command Center", "Campaigns", "Creators", "Outreach", "Operations", "Approvals", "Knowledge", "Finance", "Reports", "Integrations"];

export function AppShell({
  user,
  workspaces,
  selected,
  page,
  children,
}: {
  user: User;
  workspaces: Workspace[];
  selected?: Workspace & { role: Role };
  page: "workspaces" | "overview" | "team";
  children: React.ReactNode;
}) {
  return (
    <div className="shell">
      <aside className="sidebar">
        <Link href="/workspaces" className="brand-link"><Brand /></Link>
        <nav aria-label="Workspace navigation" className="sidebar-nav">
          <details className="workspace-menu" name="sidebar">
            <summary className="workspace-summary">
              <span className="mono menu-label">Workspace</span>
              <span className="workspace-name">{selected?.name ?? "All workspaces"}</span>
            </summary>
            <div className="workspace-options">
              {workspaces.map((workspace) => (
                <Link key={workspace.id} href={`/workspaces/${workspace.id}`} prefetch={false}
                  aria-current={workspace.id === selected?.id ? "true" : undefined}>
                  {workspace.name}
                </Link>
              ))}
              <Link href="/workspaces" aria-current={page === "workspaces" ? "page" : undefined}>Manage workspaces</Link>
            </div>
          </details>
          {selected && (
            <div className="current-navigation">
              <Link href={`/workspaces/${selected.id}`} prefetch={false} aria-current={page === "overview" ? "page" : undefined}>Overview</Link>
              {canManageTeam(selected.role) && (
                <Link href={`/workspaces/${selected.id}/team`} prefetch={false} aria-current={page === "team" ? "page" : undefined}>Team</Link>
              )}
            </div>
          )}
          <details className="future-nav" name="sidebar">
            <summary>Unavailable modules</summary>
            <ul>{futureModules.map((module) => <li key={module}>{module}</li>)}</ul>
          </details>
        </nav>
      </aside>

      <div className="shell-body">
        <header className="topbar">
          <div className="topbar-location">{selected?.name ?? "Workspaces"}</div>
          <div className="topbar-actions">
            <ThemeToggle />
            <details className="account-menu">
              <summary>Account</summary>
              <div className="account-panel">
                {user.email && <p className="account-email">{user.email}</p>}
                <dl><dt>Account ID</dt><dd className="mono">{user.id}</dd></dl>
                <form action={signOut}>
                  <SubmitButton pendingLabel="Signing out…" secondary>Sign out</SubmitButton>
                </form>
              </div>
            </details>
          </div>
        </header>
        <main className="page-content" id="main" tabIndex={-1}>{children}</main>
      </div>
    </div>
  );
}

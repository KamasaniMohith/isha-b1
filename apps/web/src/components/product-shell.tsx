"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { signOut } from "@/modules/auth/actions";
import { canManageTeam } from "@/modules/workspaces/validation";
import type { Role } from "@/lib/supabase/database";
import { Brand } from "./brand";
import { CommandPalette } from "./command-palette";
import type { PaletteDestination } from "./command-palette";
import { SubmitButton } from "./form-feedback";
import { ProductIcon } from "./product-icon";
import { ThemeToggle } from "./theme-toggle";
import { isForthcoming, navigationGroups, navigationItems, workspaceHref } from "./workspace-navigation";
import type { NavigationKey } from "./workspace-navigation";

type Workspace = { id: string; name: string };
type Menu = "workspace" | "notifications" | "account";

export function ProductShell({ account, workspaces, selected, page, preview, children }: {
  account: { id?: string; label: string; initials?: string };
  workspaces: Workspace[];
  selected?: Workspace & { role: Role; timezone: string };
  page: NavigationKey | "workspaces";
  preview?: { pending: number; notifications: readonly string[] };
  children: React.ReactNode;
}) {
  const [menu, setMenu] = useState<Menu | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [unread, setUnread] = useState(preview?.notifications.length ?? 0);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const menuTrigger = useRef<HTMLButtonElement | null>(null);
  const paletteTrigger = useRef<HTMLButtonElement>(null);
  const role = selected ? selected.role[0].toUpperCase() + selected.role.slice(1) : undefined;
  const canSeeTeam = selected ? canManageTeam(selected.role) : false;

  useEffect(() => {
    if (paletteOpen && !dialogRef.current?.open) dialogRef.current?.showModal();
  }, [paletteOpen]);

  useEffect(() => {
    function keydown(event: globalThis.KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setMenu(null);
        setPaletteOpen(true);
      }
      if (event.key === "Escape" && menu && !dialogRef.current?.open) {
        setMenu(null);
        menuTrigger.current?.focus();
        menuTrigger.current = null;
      }
    }
    function outside(event: PointerEvent) {
      if (event.target instanceof Element && !event.target.closest("[data-shell-menu]")) setMenu(null);
    }
    window.addEventListener("keydown", keydown);
    window.addEventListener("pointerdown", outside);
    return () => {
      window.removeEventListener("keydown", keydown);
      window.removeEventListener("pointerdown", outside);
    };
  }, [menu]);

  function toggleMenu(target: Menu, button: HTMLButtonElement) {
    menuTrigger.current = button;
    setMenu(menu === target ? null : target);
  }

  function destination(key: NavigationKey) {
    if (preview) return key === "overview" ? "/preview/overview" : key === "command" ? "/preview/command-center" : null;
    if (!selected || (key === "team" && !canSeeTeam)) return null;
    return workspaceHref(selected.id, key);
  }

  const destinations: PaletteDestination[] = [];
  for (const [key, label] of navigationItems) {
    const href = destination(key);
    if (href && !isForthcoming(key)) destinations.push({ label, href, kind: "Page" });
  }
  if (!preview) {
    destinations.push({ label: "Manage workspaces", href: "/workspaces", kind: "Page" });
    for (const item of workspaces) destinations.push({ label: item.name, href: workspaceHref(item.id, "overview"), kind: "Workspace" });
  }
  const initials = account.initials ?? account.label.split("@")[0].slice(0, 2).toUpperCase();

  return (
    <div className={`product-shell ${collapsed ? "sidebar-collapsed" : ""} ${preview ? "product-preview" : ""}`}>
      <aside className="product-sidebar">
        <div className="sidebar-scroll">
          <Link className="sidebar-brand" href={preview ? "/preview/overview" : "/workspaces"} aria-label="ISHA-B1 workspaces"><Brand /></Link>
          <div className={`sidebar-pulse ${preview ? "sample" : ""}`}><i aria-hidden="true" /><span>
            {preview ? `0 of 8 roles active · ${preview.pending} awaiting you` : "Workforce not connected"}
          </span></div>
          <div data-shell-menu>
            <button type="button" className="workspace-button" aria-label="Workspace" aria-expanded={menu === "workspace"}
              onClick={(event) => toggleMenu("workspace", event.currentTarget)}>
              <span className={`workspace-compact ${preview ? "preview-compact" : ""}`}><ProductIcon name="workspace" size={14} /></span>
              <span className="workspace-label"><strong>{selected?.name ?? "All workspaces"}</strong>
                {selected && <small>{preview ? "London · 4 members" : `${selected.timezone} · ${role}`}</small>}
              </span>
            </button>
            {menu === "workspace" && (
              <div className="product-menu workspace-popup">
                {preview ? <p className="empty-menu">Bloom Media · sample workspace</p> : (
                  <>
                    {workspaces.map((workspace) => (
                      <Link key={workspace.id} className="menu-item" href={workspaceHref(workspace.id, "overview")} prefetch={false}
                        aria-current={workspace.id === selected?.id ? "true" : undefined} onClick={() => setMenu(null)}>
                        {workspace.name}{workspace.id === selected?.id ? " · current" : ""}
                      </Link>
                    ))}
                    <Link className="menu-item" href="/workspaces" onClick={() => setMenu(null)}>Manage workspaces</Link>
                  </>
                )}
              </div>
            )}
          </div>

          <nav aria-label="Main navigation">
            {navigationGroups.map(([group, items]) => (
              <div className="nav-group" key={group}>
                <div className="nav-group-title">{group}</div>
                {items.map(([key, label]) => {
                  const href = destination(key);
                  const content = <><ProductIcon name={key} /><span className="nav-label">{label}</span>
                    {preview && key === "approvals" ? <span className="sidebar-count">{preview.pending}</span>
                      : !preview && href && isForthcoming(key) ? <span className="nav-status" aria-hidden="true">Later</span> : null}
                  </>;
                  return href ? (
                    <Link key={key} className="nav-item" href={href} prefetch={false} aria-label={label}
                      title={isForthcoming(key) ? `${label} · planned` : label} aria-current={page === key ? "page" : undefined}
                      onClick={() => setMenu(null)}>{content}</Link>
                  ) : (
                    <span key={key} className="nav-item" title={key === "team" && selected && !preview ? "Team · Owner or admin access" : label}>{content}</span>
                  );
                })}
              </div>
            ))}
          </nav>

          <div className="sidebar-footer">
            <button type="button" className="nav-item sidebar-collapse" aria-pressed={collapsed}
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} onClick={() => setCollapsed(!collapsed)}>
              <ProductIcon name="sidebar" /><span className="nav-label">{collapsed ? "Expand" : "Collapse"}</span>
            </button>
            {preview && <div className="sidebar-annotation">Prototype · simulated data</div>}
          </div>
        </div>
      </aside>

      <div className="product-main">
        <header className="product-header">
          <button type="button" className="search-trigger" ref={paletteTrigger} aria-label="Search or run a quick action"
            aria-haspopup="dialog" onClick={() => { setMenu(null); setPaletteOpen(true); }}>
            <ProductIcon name="search" /><span className="search-wide">Search or run a quick action</span><span className="search-compact">Search</span><kbd>Ctrl K</kbd>
          </button>
          <div className="header-spacer" />
          {preview && <span className="chip preview-status">Simulated · no external actions</span>}
          <ThemeToggle />
          <div className="header-menu" data-shell-menu>
            <button type="button" className="icon-button" aria-label="Notifications" aria-expanded={menu === "notifications"}
              onClick={(event) => toggleMenu("notifications", event.currentTarget)}>
              <ProductIcon name="bell" />{unread > 0 && <span className="notification-count" aria-hidden="true">{unread}</span>}
            </button>
            {menu === "notifications" && (
              <section className="product-menu notifications-popup" aria-label="Notifications panel">
                <div className="menu-heading"><strong>Notifications</strong>{unread > 0 && <button type="button" onClick={() => setUnread(0)}>Mark all read</button>}</div>
                {preview ? preview.notifications.map((notification) => (
                  <p key={notification} className="menu-item"><span className={`notification-mark ${unread ? "unread" : ""}`}/>{notification}</p>
                )) : <p className="empty-menu">No notifications yet.</p>}
              </section>
            )}
          </div>
          <div className="header-menu" data-shell-menu>
            <button type="button" className="icon-button account-trigger" aria-label="Account" title="Account"
              aria-expanded={menu === "account"} onClick={(event) => toggleMenu("account", event.currentTarget)}>{initials}</button>
            {menu === "account" && (
              <div className="product-menu account-popup">
                <div className="menu-profile"><strong>{account.label}</strong>
                  <div className="muted">{selected ? `${role} · ${selected.name}` : "Your account"}</div>
                </div>
                {selected && !preview && <Link className="menu-item" href={workspaceHref(selected.id, "settings")} onClick={() => setMenu(null)}>Workspace settings</Link>}
                {account.id && <details className="account-disclosure"><summary>Account ID</summary><code>{account.id}</code></details>}
                {!preview && <form className="menu-signout" action={signOut}><SubmitButton pendingLabel="Signing out…" secondary>Sign out</SubmitButton></form>}
              </div>
            )}
          </div>
        </header>
        <main className="product-page" id="main" tabIndex={-1}>{children}</main>
      </div>
      {paletteOpen && (
        <CommandPalette destinations={destinations} dialogRef={dialogRef} close={() => {
          setPaletteOpen(false); paletteTrigger.current?.focus();
        }} />
      )}
    </div>
  );
}

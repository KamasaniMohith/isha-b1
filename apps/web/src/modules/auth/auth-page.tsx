import Link from "next/link";
import { Brand } from "@/components/brand";
import { ThemeToggle } from "@/components/theme-toggle";
import { getAppOrigin, getSupabaseEnvironment } from "@/lib/env";
import { AuthForm } from "./auth-form";

const notices: Record<string, string> = {
  configuration: "Configure the development environment to open a workspace.",
  confirmation: "The confirmation link could not be verified. Try signing in or request a fresh link by registering again.",
  "signed-out": "You’ve signed out.",
};

export function AuthPage({ mode, notice }: { mode: "login" | "register"; notice?: string }) {
  const registration = mode === "register";
  const configured = Boolean(getSupabaseEnvironment() && (!registration || getAppOrigin()));
  const message = notice && Object.hasOwn(notices, notice) ? notices[notice] : null;

  return (
    <div className="auth-layout">
      <aside className="auth-rail">
        <Brand />
        <p className="auth-rail-caption">Agency workspaces</p>
      </aside>
      <div className="auth-pane">
        <header className="product-header auth-topbar"><ThemeToggle /></header>
        <main id="main" className="auth-content" tabIndex={-1}>
          <section className="panel auth-card" aria-labelledby="auth-title">
            <div className="section-heading">
              <h1 id="auth-title">{registration ? "Create your account" : "Sign in"}</h1>
              <p>{registration ? "Register with your work email to create or join a workspace." : "Use your work email to open your agency workspace."}</p>
            </div>
            {message && (configured || notice !== "configuration") && <p className="notice" role="status">{message}</p>}
            {!configured && <p className="notice" role="status">Authentication is unavailable. Check the application’s environment configuration.</p>}
            <AuthForm mode={mode} disabled={!configured} />
            <p className="auth-footer">
              {registration ? "Already have an account? " : "New to ISHA-B1? "}
              <Link href={registration ? "/login" : "/register"}>{registration ? "Sign in" : "Create an account"}</Link>
            </p>
          </section>
        </main>
      </div>
    </div>
  );
}

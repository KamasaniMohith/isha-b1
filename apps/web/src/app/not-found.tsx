import Link from "next/link";

export default function NotFound() {
  return (
    <main id="main" className="standalone">
      <h1>Page unavailable</h1>
      <p>This page does not exist or your account does not have access to it.</p>
      <Link href="/workspaces" className="button primary">Go to workspaces</Link>
    </main>
  );
}

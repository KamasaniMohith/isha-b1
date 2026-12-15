"use client";

import { ProductIcon } from "./product-icon";

export function ThemeToggle() {
  function toggleTheme() {
    const root = document.documentElement;
    const current = root.dataset.theme ?? (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    const next = current === "dark" ? "light" : "dark";
    root.dataset.theme = next;
    const secure = window.location.protocol === "https:" ? "; Secure" : "";
    document.cookie = `isha-theme=${next}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
  }

  return (
    <button type="button" className="icon-button" onClick={toggleTheme} aria-label="Toggle light and dark theme" title="Toggle light and dark theme">
      <ProductIcon name="sun" />
    </button>
  );
}

"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import type { KeyboardEvent, RefObject } from "react";
import { ProductIcon } from "./product-icon";

export type PaletteDestination = { label: string; href: string; kind: "Page" | "Workspace" };

export function CommandPalette({
  destinations, close, dialogRef,
}: {
  destinations: PaletteDestination[];
  close: () => void;
  dialogRef: RefObject<HTMLDialogElement | null>;
}) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const options = useRef<(HTMLAnchorElement | null)[]>([]);
  const needle = query.trim().toLowerCase();
  const results = destinations.filter((item) => item.label.toLowerCase().includes(needle)).slice(0, 9);

  function handleKeys(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = Math.max(0, Math.min(active + (event.key === "ArrowDown" ? 1 : -1), results.length - 1));
      setActive(next);
      options.current[next]?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter" && results[active]) {
      event.preventDefault();
      options.current[active]?.click();
    }
  }

  return (
    <dialog className="palette" ref={dialogRef} aria-labelledby="palette-title" onClose={close}
      onClick={(event) => { if (event.target === event.currentTarget) event.currentTarget.close(); }}>
      <div className="palette-content">
        <div className="palette-input">
          <input type="search" aria-label="Search navigation" placeholder="Search navigation destinations" autoFocus
            value={query} onChange={(event) => { setQuery(event.target.value); setActive(0); }} onKeyDown={handleKeys} />
          <button type="button" className="icon-button" aria-label="Close search" onClick={() => dialogRef.current?.close()}>
            <ProductIcon name="close" />
          </button>
        </div>
        <h2 id="palette-title">{needle ? "Results" : "Quick actions"}</h2>
        {results.length === 0 && <p className="empty-menu" role="status">No navigation destinations match your search.</p>}
        {results.map((item, index) => (
          <Link key={`${item.kind}:${item.href}`} href={item.href} prefetch={false} className={`product-row palette-result ${index === active ? "selected" : ""}`}
            ref={(element) => { options.current[index] = element; }}
            onFocus={() => setActive(index)} onMouseEnter={() => setActive(index)} onClick={() => dialogRef.current?.close()}>
            <span className="chip">{item.kind}</span>{item.label}
          </Link>
        ))}
      </div>
    </dialog>
  );
}

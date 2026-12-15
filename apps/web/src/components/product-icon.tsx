const paths = {
  overview: "M3 11l9-7 9 7v9H3z",
  command: "M4 17l6-6-6-6M12 19h8",
  campaigns: "M3 4h18v6H3zM3 14h12v6H3z",
  creators: "M16 11a4 4 0 10-8 0 4 4 0 008 0zM4 21c1-5 15-5 16 0",
  outreach: "M3 6l9 7 9-7M3 6v12h18V6",
  workforce: "M12 3v6M5 21v-6h14v6M12 9l-7 6M12 9l7 6",
  operations: "M4 12h4l3-8 4 16 3-8h2",
  approvals: "M5 12l5 5 9-10",
  knowledge: "M5 4h10a4 4 0 014 4v12H9a4 4 0 01-4-4z",
  finance: "M12 3v18M16 7H10a3 3 0 000 6h4a3 3 0 010 6H8",
  reports: "M5 20V10M12 20V4M19 20v-7",
  settings: "M12 9a3 3 0 100 6 3 3 0 000-6zM4 12h2M18 12h2M12 4v2M12 18v2",
  integrations: "M9 7V3M15 7V3M7 7h10v5a5 5 0 01-10 0zM12 17v4",
  team: "M8 11a3 3 0 100-6 3 3 0 000 6zM2 20c0-5 12-5 12 0M17 11a3 3 0 100-6M18 15c3 1 4 3 4 5",
  search: "M11 4a7 7 0 100 14 7 7 0 000-14zM20 20l-4-4",
  bell: "M6 17V11a6 6 0 0112 0v6l2 2H4zM10 21h4",
  sun: "M12 7a5 5 0 100 10 5 5 0 000-10zM12 2v2M12 20v2M2 12h2M20 12h2",
  clip: "M20 11l-8 8a5 5 0 01-7-7l8-8a3 3 0 014 4l-8 8a1 1 0 01-2-2l7-7",
  send: "M4 12l16-8-6 16-3-7z",
  sidebar: "M4 4h16v16H4zM9 4v16",
  workspace: "M4 7h16v13H4zM8 7V4h8v3",
  close: "M6 6l12 12M18 6 6 18",
} as const;

export function ProductIcon({ name, size = 16 }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>
  );
}

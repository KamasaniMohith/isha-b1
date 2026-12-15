export const navigationGroups = [
  ["Workspace", [["overview", "Overview"], ["command", "Command Center"]]],
  ["Agency operations", [["campaigns", "Campaigns"], ["creators", "Creators"], ["outreach", "Outreach"]]],
  ["AI operations", [["workforce", "AI Workforce"], ["operations", "Operations"], ["approvals", "Approvals"], ["knowledge", "Knowledge"]]],
  ["Business", [["finance", "Finance"], ["reports", "Reports"]]],
  ["Administration", [["settings", "Settings"], ["integrations", "Integrations"], ["team", "Team"]]],
] as const;

export type NavigationKey = typeof navigationGroups[number][1][number][0];
export const navigationItems = navigationGroups.flatMap(([, items]) => [...items]);

export const forthcomingModules = {
  campaigns: "Campaign records, deadlines and delivery tracking will appear here.",
  creators: "Creator records and discovery will appear here.",
  outreach: "Drafts, follow-ups and outreach activity will appear here.",
  workforce: "Workforce roles and assignments will appear here.",
  operations: "Execution history and operational activity will appear here.",
  approvals: "Actions that need your approval will appear here.",
  knowledge: "Campaign briefs, contracts and agency knowledge will appear here.",
  finance: "Budgets, fees and other authorized finance records will appear here.",
  reports: "Campaign and client reports will appear here.",
  integrations: "Connections and their status will appear here.",
} as const;

export function workspaceHref(workspaceId: string, route: NavigationKey) {
  const root = `/workspaces/${workspaceId}`;
  return route === "overview" ? root : `${root}/${route === "command" ? "command-center" : route}`;
}

export function isForthcoming(key: string): key is keyof typeof forthcomingModules {
  return Object.hasOwn(forthcomingModules, key);
}

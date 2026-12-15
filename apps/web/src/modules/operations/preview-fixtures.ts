import type { Execution, OverviewSample } from "./presentation";

// Iteration 02 presentation fixtures. The development preview is their only caller.
export const overviewSample: OverviewSample = {
  campaigns: [
    { id: "glow", label: "Glow Skincare", title: "Glow Skincare — Winter Launch", day: "18/30", delivered: 55, status: "On track",
      summary: "On schedule overall. 6 creators have not submitted reels due in 3 days.", metrics: "12/20 reels · 21/40 stories · $10,000 · 20 creators" },
    { id: "nw", label: "Northwind Outdoors", title: "Northwind — Trail Season", day: "22/35", delivered: 40, status: "At risk",
      summary: "Delivery is behind and the brief and contract disagree on story count.", metrics: "5/12 reels · 14/36 stories · $14,500 · 12 creators" },
    { id: "kiko", label: "Kiko Tea", title: "Kiko Tea — Spring Sips", day: "14/28", delivered: 60, status: "Watch",
      summary: "Two reels overdue (Priya Nair, Jonas Berg). Otherwise healthy.", metrics: "6/10 reels · 12/20 stories · $6,200 · 10 creators" },
    { id: "atl", label: "Atlas Travel Co", title: "Atlas Travel — City Breaks", day: "9/40", delivered: 18, status: "At risk",
      summary: "Creator shortlist has waited 4 days for client approval, so production is blocked.", metrics: "3/15 reels · 5/30 stories · $18,000 · 15 creators" },
    { id: "lum", label: "Lumen Audio", title: "Lumen Audio — Earbuds Drop", day: "12/21", delivered: 92, status: "On track",
      summary: "Ahead of plan. Final report scheduled.", metrics: "7/8 reels · 15/16 stories · $9,000 · 8 creators" },
    { id: "ver", label: "Verde Pet", title: "Verde Pet — Summer Pups", day: "7/30", delivered: 44, status: "On track",
      summary: "On schedule. 3 deliverables pending. No signed agreement on file.", metrics: "4/9 reels · 8/18 stories · $5,400 · 9 creators" },
  ],
  attention: [
    { title: "6 Glow reels missing, due in 3 days", agency: "Glow Skincare", detail: "Late reels threaten the 30-day window and usage-rights timeline.", level: "High", action: "Review drafted follow-ups" },
    { title: "Northwind contract and brief disagree on story count", agency: "Northwind Outdoors", detail: "3 vs 5 stories per creator is a scope gap of about $2,900.", level: "High", action: "Analyze contract obligations" },
    { title: "Atlas shortlist waiting on client for 4 days", agency: "Atlas Travel Co", detail: "Production is blocked until the client signs off.", level: "Medium", action: "Run risk review" },
    { title: "2 Kiko reels overdue", agency: "Kiko Tea", detail: "Priya Nair and Jonas Berg are 2 and 3 days late.", level: "Medium", action: "Prepare follow-ups" },
  ],
  approvals: [
    { title: "Send follow-up to 6 Glow creators", kind: "External email" },
    { title: "Extend Northwind story deadline by 4 days", kind: "Campaign change" },
    { title: "Send weekly report to Lumen Audio", kind: "Client report" },
    { title: "Approve payment request — Tomás Reyes, $450", kind: "Creator payment" },
  ],
  assignments: {
    "Campaign Coordinator": "Extend Northwind story deadline by 4 days",
    "Outreach Specialist": "Send follow-up to 6 Glow creators",
    "Finance Analyst": "Approve payment request — Tomás Reyes, $450",
    "Reporting Specialist": "Send weekly report to Lumen Audio",
  },
  accomplished: [
    { time: "08:12", title: "Campaign brief analyzed", detail: "Glow brief v3 parsed: 20 reels, 40 stories, 90-day usage rights." },
    { time: "08:31", title: "Contract discrepancy flagged", detail: "Northwind agreement says 3 stories per creator; brief says 5." },
    { time: "08:47", title: "Missing deliverable identified", detail: "6 Glow creators have no reel submission with 3 days left." },
    { time: "09:02", title: "Follow-ups drafted", detail: "6 drafts prepared. Awaiting approval." },
    { time: "09:20", title: "Campaign report generated", detail: "Lumen Audio week-2 report generated and verified." },
  ],
};

export const notificationSamples = [
  "6 follow-up drafts are ready for approval",
  "Contract discrepancy flagged on Northwind",
  "Lumen weekly report is ready to send",
] as const;

export const executionSamples: readonly Execution[] = [
  {
    id: "risk", objective: "Review all active campaigns and identify risks.", time: "08:00", context: "All campaigns", status: "Completed",
    steps: ["completed", "completed", "completed", "completed", "completed", "completed", "completed"],
    tasks: [
      { role: "Campaign Coordinator", task: "Read deliverable trackers", status: "Completed" },
      { role: "Campaign Coordinator", task: "Score schedule and scope risk", status: "Completed" },
      { role: "Contract Analyst", task: "Cross-check contract scope", status: "Completed" },
    ],
    findings: overviewSample.campaigns.slice(0, 4).map((item) => ({
      title: item.label, detail: item.summary,
      tone: item.status === "At risk" ? "danger" : item.status === "Watch" ? "warning" : "success",
      evidence: [`Tracker · ${item.label}`, ...(item.id === "nw" || item.id === "atl" ? [`Agreement · ${item.label}`] : [])],
    })),
    deliverable: {
      title: "Risk register", columns: ["Campaign", "Status", "Delivered", "Day"],
      rows: overviewSample.campaigns.map((item) => [item.label, item.status, `${item.delivered}%`, item.day]),
    },
    evidence: [
      "Tracker · Glow Skincare", "Tracker · Northwind Outdoors", "Agreement · Northwind Outdoors",
      "Tracker · Kiko Tea", "Tracker · Atlas Travel Co", "Agreement · Atlas Travel Co",
    ],
  },
  {
    id: "approval", objective: "Prepare follow-up messages for missing content.", context: "Glow Skincare", time: "09:02",
    status: "Awaiting approval", steps: ["completed", "completed", "completed", "completed", "awaiting", "pending", "pending"],
    tasks: [{ role: "Outreach Specialist", task: "Draft creator follow-ups", status: "Completed" }],
    messages: [{ id: "follow-up-objective", author: "requester", text: "Prepare follow-up messages for missing content." }],
    approval: { title: overviewSample.approvals[0].title, detail: "6 reels due in 3 days have not been submitted. Sample approval only.", status: "Pending approval" },
  },
  {
    id: "failed", objective: "Analyze contractual obligations against campaign briefs.", context: "Northwind Outdoors", time: "09:12",
    status: "Failed", steps: ["completed", "failed", "pending", "pending", "pending", "pending", "pending"], tasks: [],
    issue: "The Northwind agreement could not be opened in this example.",
  },
];

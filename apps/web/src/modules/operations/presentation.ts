export const suggestedCommands = [
  ["Review campaign risks", "Review all active campaigns and identify risks."],
  ["Analyze contract obligations", "Analyze contractual obligations against campaign briefs."],
  ["Prepare creator follow-ups", "Prepare follow-up messages for missing content."],
  ["Generate campaign report", "Generate a client-ready campaign report."],
  ["Summarize outstanding payments", "Summarize outstanding creator payments."],
] as const;

export const workforceRoles = [
  "AI Operations Manager", "Campaign Coordinator", "Creator Researcher", "Outreach Specialist",
  "Contract Analyst", "Content Analyst", "Finance Analyst", "Reporting Specialist",
] as const;

export const lifecycleLabels = ["Understand", "Gather", "Plan", "Act", "Approve", "Verify", "Present"] as const;
export type Tone = "neutral" | "success" | "warning" | "danger" | "active";
export type CampaignContext = { id: string; label: string; title: string; summary: string };
export type PreviewCampaign = CampaignContext & {
  day: string;
  delivered: number;
  status: "On track" | "Watch" | "At risk";
  metrics: string;
};

export type OverviewSample = {
  campaigns: readonly PreviewCampaign[];
  attention: readonly { title: string; agency: string; detail: string; level: "High" | "Medium"; action: string }[];
  approvals: readonly { title: string; kind: string }[];
  assignments: Readonly<Partial<Record<typeof workforceRoles[number], string>>>;
  accomplished: readonly { time: string; title: string; detail: string }[];
};

export type ExecutionStatus = "Queued" | "Running" | "Awaiting approval" | "Completed" | "Failed" | "Cancelled";
export type StepState = "pending" | "completed" | "running" | "awaiting" | "failed" | "cancelled";
export type Execution = {
  id: string;
  objective: string;
  context: string;
  time: string;
  status: ExecutionStatus;
  steps: readonly StepState[];
  tasks: readonly { role: string; task: string; status: ExecutionStatus }[];
  findings?: readonly { title: string; detail: string; evidence: readonly string[]; tone: Tone }[];
  deliverable?: { title: string; columns: readonly string[]; rows: readonly (readonly string[])[] };
  evidence?: readonly string[];
  messages?: readonly { id: string; author: "requester" | "workforce"; text: string }[];
  approval?: { title: string; detail: string; status: "Pending approval" | "Approved" | "Rejected" };
  issue?: string;
};

export function statusTone(status: string): Tone {
  switch (status) {
    case "On track":
    case "Completed":
    case "Approved":
      return "success";
    case "Watch":
    case "Queued":
    case "Awaiting approval":
    case "Pending approval":
    case "Medium":
      return "warning";
    case "At risk":
    case "Failed":
    case "Rejected":
    case "High":
      return "danger";
    case "Running":
      return "active";
    default:
      return "neutral";
  }
}

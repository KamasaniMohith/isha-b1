import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

test.use({ actionTimeout: 15_000, navigationTimeout: 30_000 });

const bloom = "/workspaces/11111111-1111-4111-8111-111111111111";

async function signIn(page: Page, email = "owner@example.test") {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill("fixture-local-access");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Your workspaces" })).toBeVisible();
}

async function createCampaignCreatorAssignment(page: Page) {
  const suffix = Date.now().toString();
  const brandName = "Outreach Brand " + suffix;
  const campaignName = "Outreach Campaign " + suffix;
  const creatorName = "Outreach Creator " + suffix;

  await page.goto(bloom + "/campaigns/clients/new");
  await page.getByLabel("Brand name").fill(brandName);
  await page.getByRole("button", { name: "Create client" }).click();
  await expect(page.getByRole("heading", { name: brandName })).toBeVisible({ timeout: 25_000 });
  await page.getByRole("link", { name: "New campaign" }).click();
  await page.getByLabel("Campaign name").fill(campaignName);
  await page.getByRole("button", { name: "Create campaign" }).click();
  await expect(page.getByRole("heading", { name: campaignName })).toBeVisible({ timeout: 25_000 });
  const campaignUrl = page.url().split("?")[0];
  const campaignId = campaignUrl.split("/").at(-1)!;

  await page.goto(bloom + "/creators/new");
  await page.getByLabel("Creator name").fill(creatorName);
  await page.getByLabel("Platform").fill("Instagram");
  await page.getByLabel("Social handle").fill("outreach" + suffix);
  await page.getByRole("button", { name: "Create creator" }).click();
  await expect(page.getByRole("heading", { name: creatorName })).toBeVisible({ timeout: 25_000 });
  const creatorId = page.url().split("/").at(-1)!;

  await page.goto(campaignUrl + "?tab=creators");
  await page.getByLabel("Creator", { exact: true }).selectOption({ label: creatorName });
  await page.getByRole("button", { name: "Add to campaign" }).click();
  await expect(page.getByRole("link", { name: creatorName })).toBeVisible();
  return { campaignId, creatorId, campaignName, creatorName, candidate: campaignId + ":" + creatorId };
}

async function createDraft(page: Page, candidate: string, subject: string) {
  await page.goto(bloom + "/outreach");
  await page.getByText("Write a manual draft", { exact: true }).click();
  await page.getByLabel("Assigned creator and campaign").selectOption(candidate);
  await page.getByLabel("Subject").fill(subject);
  await page.getByLabel("Message").fill("Manually authored copy for " + subject + ".");
  await page.getByRole("button", { name: "Save manual draft" }).click();
  await expect(page.getByRole("status").getByText(/Manual draft saved/)).toBeVisible();
  const conversationLink = page.locator("a.outreach-row").first();
  await expect(conversationLink).toBeVisible();
  return await conversationLink.getAttribute("href");
}

test("persists draft, approval, simulated send, rejection, follow-up, and reply workflows", async ({ page, browser }) => {
  test.setTimeout(300_000);
  await signIn(page);
  const context = await createCampaignCreatorAssignment(page);

  const approvedSubject = "Approved manual outreach " + Date.now();
  const conversationPath = await createDraft(page, context.candidate, approvedSubject);
  expect(conversationPath).toBeTruthy();
  await page.screenshot({ path: test.info().outputPath("outreach-inbox-desktop.png"), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: test.info().outputPath("outreach-inbox-mobile.png"), fullPage: true });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(conversationPath!);
  await expect(page.getByRole("heading", { name: context.creatorName })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: test.info().outputPath("outreach-thread-mobile.png"), fullPage: true });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByText("Edit manual draft", { exact: true }).click();
  await page.getByLabel("Message").fill("Edited by a person before requesting approval.");
  await page.getByRole("button", { name: "Save draft edits" }).click();
  await expect(page.getByRole("status").getByText(/Revised draft saved/)).toBeVisible();
  await page.getByRole("button", { name: "Request approval" }).click();
  await expect(page.getByText(/Agency · Pending approval/)).toBeVisible();

  const viewerContext = await browser.newContext({ baseURL: "http://127.0.0.1:3210" });
  try {
    const viewerPage = await viewerContext.newPage();
    await signIn(viewerPage, "viewer@example.test");
    await viewerPage.goto(bloom + "/approvals");
    await expect(viewerPage.getByText(approvedSubject, { exact: true })).toBeVisible();
    await expect(viewerPage.getByRole("button", { name: "Approve message" })).toHaveCount(0);
    await viewerPage.goto("/workspaces/22222222-2222-4222-8222-222222222222/outreach");
    await expect(viewerPage.getByRole("heading", { name: "Page unavailable" })).toBeVisible();
  } finally {
    await viewerContext.close();
  }

  await page.goto(bloom + "/approvals");
  const approvalCard = page.locator(".outreach-approval-list > li").filter({ hasText: approvedSubject });
  await approvalCard.getByRole("button", { name: "Approve message" }).click();
  await expect(approvalCard).toHaveCount(0);
  await page.goto(conversationPath!);
  await expect(page.getByText(/Agency · Approved/)).toBeVisible();
  await page.getByRole("button", { name: "Record simulated send" }).click();
  await expect(page.getByText(/no external message sent/)).toBeVisible();
  await expect(page.getByText(/Agency · Simulated sent/)).toBeVisible();
  await expect(page.getByText("Message · Simulated sent")).toBeVisible();
  await expect(page.getByText("Contacted", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText("Edited by a person before requesting approval.")).toBeVisible();
  await expect(page.getByText("Simulated at", { exact: false })).toBeVisible();

  const rejectedSubject = "Rejected manual outreach " + Date.now();
  const rejectedPath = await createDraft(page, context.candidate, rejectedSubject);
  await page.goto(rejectedPath!);
  await page.getByRole("button", { name: "Request approval" }).click();
  await page.goto(bloom + "/approvals");
  const rejectedCard = page.locator(".outreach-approval-list > li").filter({ hasText: rejectedSubject });
  await rejectedCard.getByLabel("Rejection reason").fill("The campaign owner declined this copy.");
  await rejectedCard.getByRole("button", { name: "Reject message" }).click();
  await expect(rejectedCard).toHaveCount(0);
  await page.goto(rejectedPath!);
  await expect(page.getByText(/Agency · Rejected/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Record simulated send" })).toHaveCount(0);
  const revisedSubject = rejectedSubject + " revised";
  await page.getByText("Revise rejected draft", { exact: true }).click();
  await page.getByLabel("Subject").fill(revisedSubject);
  await page.getByLabel("Message").fill("Revised copy for a fresh approval.");
  await page.getByRole("button", { name: "Save draft edits" }).click();
  await expect(page.getByRole("status").getByText(/Revised draft saved/)).toBeVisible();
  await expect(page.getByText(/Rejected by/)).toBeVisible();
  await page.getByRole("button", { name: "Request approval" }).click();
  await page.goto(bloom + "/approvals");
  await page.locator(".outreach-approval-list > li").filter({ hasText: revisedSubject })
    .getByRole("button", { name: "Approve message" }).click();
  await page.goto(rejectedPath!);
  await expect(page.getByText(/Rejected by/)).toBeVisible();
  const revisedMessage = page.locator(".outreach-thread > li").filter({ hasText: revisedSubject });
  await expect(revisedMessage.getByText(/Approved by/)).toBeVisible();
  await page.getByRole("button", { name: "Record simulated send" }).click();
  await expect(page.getByText(/Agency · Simulated sent/)).toBeVisible();
  await expect(page.getByText("Revised copy for a fresh approval.")).toBeVisible();

  const initialSubject = "Sequence initial " + Date.now();
  await page.goto(bloom + "/outreach?view=sequences");
  await page.getByText("Create a manual outreach sequence", { exact: true }).click();
  await page.getByLabel("Assigned creator and campaign").selectOption(context.candidate);
  await page.getByLabel("Initial subject").fill(initialSubject);
  await page.getByLabel("Initial message").fill("Manual sequence opening.");
  await page.getByLabel("Follow-up 1 interval (days)").fill("1");
  await page.getByLabel("Follow-up 1 subject").fill("Sequence follow-up");
  await page.getByLabel("Follow-up 1 message").fill("Manual follow-up text.");
  await page.getByRole("button", { name: "Save sequence and initial draft" }).click();
  await expect(page.getByRole("status").getByText(/Sequence saved/)).toBeVisible();
  await page.goto(conversationPath!);
  await page.getByRole("button", { name: "Request approval" }).last().click();
  await page.goto(bloom + "/approvals");
  await page.locator(".outreach-approval-list > li").filter({ hasText: initialSubject })
    .getByRole("button", { name: "Approve message" }).click();
  await page.goto(conversationPath!);
  await page.getByRole("button", { name: "Record simulated send" }).last().click();
  await page.goto(bloom + "/outreach?view=follow-ups");
  await expect(page.getByText("Sequence follow-up", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Create follow-up draft" }).click();
  await expect(page.getByRole("status").getByText(/Follow-up draft created/)).toBeVisible();
  await page.goto(conversationPath!);
  await page.getByText("Record a simulated creator reply", { exact: true }).click();
  await page.getByLabel("Simulated reply").fill("We are interested in learning more.");
  await page.getByRole("button", { name: "Record simulated reply" }).click();
  await expect(page.getByText("Simulated creator reply")).toBeVisible();
  await expect(page.getByText(/Agency · Cancelled/)).toBeVisible();
  await expect(page.getByText("Responded", { exact: true })).toHaveCount(2);
  await page.goto(bloom + "/outreach?view=follow-ups");
  await expect(page.getByText("Sequence follow-up", { exact: false })).toHaveCount(0);
});

test("supports sequence pause, resume, and cancellation controls", async ({ page }) => {
  test.setTimeout(240_000);
  await signIn(page);
  const context = await createCampaignCreatorAssignment(page);
  const sequenceSubject = "Pause flow " + Date.now();
  await page.goto(bloom + "/outreach?view=sequences");
  await page.getByText("Create a manual outreach sequence", { exact: true }).click();
  await page.getByLabel("Assigned creator and campaign").selectOption(context.candidate);
  await page.getByLabel("Initial subject").fill(sequenceSubject);
  await page.getByLabel("Initial message").fill("Manual opening.");
  await page.getByLabel("Follow-up 1 subject").fill("Later follow-up");
  await page.getByLabel("Follow-up 1 message").fill("Manual text.");
  await page.getByRole("button", { name: "Save sequence and initial draft" }).click();
  await expect(page.getByRole("status").getByText(/Sequence saved/)).toBeVisible();

  const threadHref = await page.getByRole("link", { name: "Open conversation" }).first().getAttribute("href");
  await page.goto(threadHref!);
  await page.getByRole("button", { name: "Request approval" }).click();
  await page.goto(bloom + "/approvals");
  const sequenceApproval = page.locator(".outreach-approval-list > li").filter({ hasText: sequenceSubject });
  await sequenceApproval.getByRole("button", { name: "Approve message" }).click();
  await expect(sequenceApproval).toHaveCount(0);
  await page.goto(threadHref!);
  await page.getByRole("button", { name: "Record simulated send" }).click();

  await page.goto(bloom + "/outreach?view=sequences");
  const row = page.locator(".outreach-sequence-row").first();
  await row.getByRole("button", { name: "Pause" }).click();
  await expect(row.getByText("Paused", { exact: true })).toBeVisible();
  await row.getByRole("button", { name: "Resume" }).click();
  await expect(row.getByText("Active", { exact: true })).toBeVisible();
  await row.getByRole("button", { name: "Cancel" }).click();
  await expect(row.getByText("Cancelled", { exact: true })).toBeVisible();
  await row.getByRole("link", { name: "Open conversation" }).click();
  await expect(page.getByText("Sequence · Sequence cancelled")).toBeVisible();
});

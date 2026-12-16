import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

test.use({ actionTimeout: 15_000, navigationTimeout: 30_000 });

const workspace = "/workspaces/11111111-1111-4111-8111-111111111111";
const cedarCampaign = "/workspaces/22222222-2222-4222-8222-222222222222/campaigns/753ecbe5-48a9-4050-9131-f383e5464e94";

async function signIn(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill("fixture-local-access");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Your workspaces" })).toBeVisible();
}

async function selectTab(page: Page, name: string) {
  await page.getByRole("navigation", { name: "Campaign sections" }).getByRole("link", { name, exact: true }).click();
}

test("persists agency operations through campaign and deliverable workflows and enforces viewer restrictions", async ({ page, browser }) => {
  test.setTimeout(240_000);
  await signIn(page, "owner@example.test");
  await page.goto(workspace + "/campaigns/clients/new");
  await page.getByLabel("Brand name").fill("Lantern Brand");
  await page.getByLabel("Industry").fill("Media");
  await page.getByRole("button", { name: "Create client" }).click();
  await expect(page.getByRole("heading", { name: "Lantern Brand" })).toBeVisible({ timeout: 25_000 });
  await page.reload();
  await expect(page.getByLabel("Brand name")).toHaveValue("Lantern Brand");
  await page.getByRole("link", { name: "New campaign" }).click();
  await page.getByLabel("Campaign name").fill("Lantern Launch");
  await page.getByLabel("Campaign manager").selectOption({ label: "You" });
  await page.getByLabel("Creator target").fill("1");
  await page.getByLabel("Deliverable target").fill("1");
  await page.getByLabel("Campaign brief").fill("Manual brief for the autumn launch.");
  await page.getByRole("button", { name: "Create campaign" }).click();
  await expect(page.getByRole("heading", { name: "Lantern Launch" })).toBeVisible({ timeout: 25_000 });
  const campaignUrl = page.url().split("?")[0];
  await page.getByText("Edit campaign", { exact: true }).click();
  await page.getByLabel("Objectives").fill("Work with one creator.");
  await page.getByRole("button", { name: "Save campaign" }).click();
  await expect(page.getByRole("definition").filter({ hasText: "Work with one creator." })).toBeVisible();
  await page.getByRole("button", { name: "Move to Planning" }).click();
  await expect(page.getByRole("button", { name: "Move to Sourcing" })).toBeVisible();
  await selectTab(page, "Budget");
  await page.getByLabel("Amount").fill("1200");
  await page.getByLabel("Currency").fill("USD");
  await page.getByRole("button", { name: "Save campaign budget" }).click();
  await expect(page.getByText("USD 1,200.00")).toBeVisible();
  await page.reload();
  await expect(page.getByText("USD 1,200.00")).toBeVisible();

  await page.goto(workspace + "/creators/new");
  await page.getByLabel("Creator name").fill("Riley Example");
  await page.getByLabel("Platform").fill("Instagram");
  await page.getByLabel("Social handle").fill("@rileyexample");
  await page.getByRole("button", { name: "Create creator" }).click();
  await expect(page.getByRole("heading", { name: "Riley Example" })).toBeVisible({ timeout: 25_000 });
  await page.getByLabel("Relationship stage").selectOption("confirmed");
  await page.getByRole("button", { name: "Save creator", exact: true }).click();
  await expect(page.getByText("Creator · Stage changed")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Relationship stage")).toHaveValue("confirmed");

  await page.goto(campaignUrl + "?tab=creators");
  await page.getByLabel("Creator", { exact: true }).selectOption({ label: "Riley Example" });
  await page.getByLabel("Agreed deliverable requirements").fill("One edited clip.");
  await page.getByRole("button", { name: "Add to campaign" }).click();
  await expect(page.getByRole("link", { name: "Riley Example" })).toBeVisible();
  await expect(page.getByText(/No unassigned creators/)).toBeVisible();
  await page.reload();
  await expect(page.getByText(/No unassigned creators/)).toBeVisible();
  await page.getByText("Edit participation", { exact: true }).click();
  await page.getByLabel("Participation stage").selectOption("confirmed");
  await page.getByRole("button", { name: "Save participation" }).click();
  await expect(page.getByText("Confirmed", { exact: true }).first()).toBeVisible();

  await selectTab(page, "Deliverables");
  await page.getByLabel("Assigned creator").selectOption({ label: "Riley Example" });
  await page.getByLabel("Deliverable type").fill("Launch clip");
  await page.getByLabel("Platform").fill("Instagram");
  await page.getByLabel("Due date").fill(new Date(Date.now() - 86400000).toISOString().slice(0, 10));
  await page.getByRole("button", { name: "Create deliverable" }).click();
  await expect(page.getByRole("heading", { name: /Launch clip/ })).toBeVisible();
  await expect(page.getByText("Overdue", { exact: true })).toBeVisible();
  await page.getByText("Update deliverable status").click();
  await page.getByLabel("Submission URL").fill("https://example.test/clip-v1");
  await page.getByRole("button", { name: "Record status update" }).click();
  await expect(page.getByText("Submitted · Revision 1")).toBeVisible();
  await page.getByLabel("Action", { exact: true }).selectOption("revision_requested");
  await page.getByLabel("Revision requested", { exact: true }).fill("Restore the caption.");
  await page.getByRole("button", { name: "Record status update" }).click();
  await expect(page.getByText("Revision requested · Revision 1")).toBeVisible();
  await page.getByLabel("Action", { exact: true }).selectOption("submitted");
  await page.getByLabel("Submission URL").fill("https://example.test/clip-v2");
  await page.getByRole("button", { name: "Record status update" }).click();
  await expect(page.getByText("Submitted · Revision 2")).toBeVisible();
  await page.getByLabel("Action", { exact: true }).selectOption("approved");
  await page.getByRole("button", { name: "Record status update" }).click();
  await expect(page.getByText("Approved · Revision 2")).toBeVisible();

  await selectTab(page, "Overview");
  for (const stage of ["Sourcing", "Recruitment", "Production", "Review", "Publishing", "Reporting"]) {
    await page.getByRole("button", { name: "Move to " + stage, exact: true }).click();
  }
  await page.getByRole("button", { name: "Move to Completed", exact: true }).click();
  await expect(page.getByText("Publish or cancel all open deliverables before completing this campaign.", { exact: true })).toBeVisible();
  await page.getByText("Archive campaign", { exact: true }).click();
  await page.getByRole("button", { name: "Confirm archive", exact: true }).click();
  await expect(page.getByText("Publish or cancel all open deliverables before archiving this campaign.", { exact: true })).toBeVisible();
  await expect(page.getByRole("main").getByText("Reporting", { exact: true })).toBeVisible();
  await selectTab(page, "Deliverables");
  await page.getByText("Update deliverable status").click();
  await page.getByLabel("Action", { exact: true }).selectOption("published");
  await page.getByLabel("Publication URL").fill("https://example.test/launch-live");
  await page.getByLabel("Evidence description").fill("Manual publication reference");
  await page.getByRole("button", { name: "Record status update" }).click();
  await expect(page.getByText("Published · Revision 2")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("link", { name: "Submission link" })).toHaveCount(2);
  await expect(page.getByRole("link", { name: "Publication link" })).toHaveAttribute("href", "https://example.test/launch-live");
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.screenshot({ path: test.info().outputPath("deliverable-history.png"), fullPage: true, caret: "initial" });

  await selectTab(page, "Overview");
  await expect(page.getByText("1 / 1 recorded published / planned")).toBeVisible();
  await page.goto(workspace);
  await expect(page.getByText("1 / 1 recorded published", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Recent activity" })).toBeVisible();
  await page.goto(workspace + "/command-center");
  await expect(page.getByLabel("Campaign context").locator("option").filter({ hasText: "Lantern Launch" })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Delegate", exact: true })).toBeDisabled();

  await page.goto(workspace + "/campaigns?view=board&q=Lantern");
  await expect(page.getByRole("link", { name: "Lantern Launch" })).toBeVisible();
  await page.goto(workspace + "/creators?q=Riley");
  await expect(page.getByRole("link", { name: "Riley Example" })).toBeVisible();

  const viewer = await browser.newContext({ baseURL: "http://127.0.0.1:3210", viewport: { width: 390, height: 844 }, colorScheme: "dark" });
  try {
    const viewerPage = await viewer.newPage();
    await signIn(viewerPage, "viewer@example.test");
    await viewerPage.goto(campaignUrl + "?tab=budget");
    await expect(viewerPage.getByText("Finance access is required.")).toBeVisible();
    await expect(viewerPage.getByText("USD 1,200.00")).toHaveCount(0);
    await expect(viewerPage.getByRole("button", { name: "Save campaign budget" })).toHaveCount(0);
    const overflows = await viewerPage.locator("main").evaluate((main) => main.scrollWidth > main.clientWidth);
    expect(overflows).toBe(false);
    await viewerPage.screenshot({ path: test.info().outputPath("restricted-budget-mobile.png"), caret: "initial" });
    await viewerPage.goto(cedarCampaign);
    await expect(viewerPage.getByRole("heading", { name: "Page unavailable" })).toBeVisible();
    await viewerPage.goto(workspace + "/creators");
    await expect(viewerPage.getByRole("link", { name: "New creator" })).toHaveCount(0);
  } finally {
    await viewer.close();
  }

  await page.goto(campaignUrl);
  await page.getByRole("button", { name: "Move to Completed", exact: true }).click();
  await expect(page.getByRole("main").getByText("Completed", { exact: true })).toBeVisible();
  await selectTab(page, "Deliverables");
  await expect(page.getByRole("button", { name: "Create deliverable", exact: true })).toHaveCount(0);
  await selectTab(page, "Overview");
  await page.getByText("Archive campaign", { exact: true }).click();
  await page.getByRole("button", { name: "Confirm archive", exact: true }).click();
  await expect(page.getByRole("main").getByText("Archived", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("main").getByText("Archived", { exact: true })).toBeVisible();
});

import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

const bloom = "/workspaces/11111111-1111-4111-8111-111111111111";
const denied = "/workspaces/44444444-4444-4444-8444-444444444444";

async function signIn(page: Page, email = "owner@example.test") {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill("fixture-local-access");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Your workspaces" })).toBeVisible();
}

test("navigates with the palette and sidebar while live operations remain unavailable", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto(bloom + "/command-center");
  await expect(page).toHaveURL(/\/login$/);
  await signIn(page);
  await page.goto(bloom);
  await expect(page.getByRole("heading", { name: "Bloom Media · Operations HQ" })).toBeVisible();
  await expect(page.getByText("Tuesday · sample data")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Delegate", exact: true })).toBeDisabled();

  await page.getByRole("button", { name: "Notifications" }).click();
  await expect(page.getByText("No notifications yet.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Notifications" })).toBeFocused();
  await expect(page.getByText("No notifications yet.")).toHaveCount(0);

  await page.keyboard.press("Control+k");
  await expect(page.getByRole("searchbox", { name: "Search navigation" })).toBeFocused();
  await page.getByRole("searchbox", { name: "Search navigation" }).fill("finance");
  await expect(page.getByText("No navigation destinations match your search.")).toBeVisible();
  await page.getByRole("searchbox", { name: "Search navigation" }).fill("command center");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/command-center$/);
  await expect(page.getByRole("link", { name: "Command Center" })).toHaveAttribute("aria-current", "page");
  await page.getByRole("button", { name: "Review campaign risks" }).click();
  await expect(page.getByRole("textbox", { name: "Objective" })).toHaveValue("Review all active campaigns and identify risks.");
  await expect(page.getByRole("button", { name: "Delegate", exact: true })).toBeDisabled();

  await Promise.all([
    page.waitForURL(/\/campaigns$/, { timeout: 25_000 }),
    page.getByRole("link", { name: "Campaigns", exact: true }).click(),
  ]);
  await expect(page.getByRole("heading", { name: "Campaigns", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await expect(page.locator(".product-sidebar")).toHaveCSS("width", "56px");
  await page.getByRole("button", { name: "Expand sidebar" }).click();
  await expect(page.locator(".product-sidebar")).toHaveCSS("width", "228px");

  await page.goto(denied + "/command-center");
  await expect(page.getByRole("heading", { name: "Page unavailable" })).toBeVisible();
  await page.goto(denied + "/campaigns");
  await expect(page.getByRole("heading", { name: "Page unavailable" })).toBeVisible();
});

test("preserves viewer finance, team and cross-tenant restrictions", async ({ page }) => {
  await signIn(page, "viewer@example.test");
  await expect(page.getByRole("link", { name: "Cedar Studio", exact: true })).toHaveCount(0);
  await page.goto(bloom + "/settings");
  await expect(page.getByText("Restricted", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Team", exact: true })).toHaveCount(0);
  await page.goto(bloom + "/team");
  await expect(page.getByRole("heading", { name: "Page unavailable" })).toBeVisible();
  await page.goto("/workspaces/22222222-2222-4222-8222-222222222222/command-center");
  await expect(page.getByRole("heading", { name: "Page unavailable" })).toBeVisible();
});

test("presents labelled sample executions, findings, evidence and approval states", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/preview/command-center?tab=history");
  await expect(page.getByText("Simulated · no external actions")).toBeVisible();
  await page.getByRole("button", { name: /Review all active campaigns/ }).click();
  await expect(page.getByRole("list", { name: "Execution lifecycle" })).toBeVisible();
  await expect(page.getByText("On schedule overall. 6 creators have not submitted reels due in 3 days.", { exact: true })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("command-result-light.png") });
  await page.getByRole("button", { name: "Deliverable" }).click();
  await expect(page.getByText("Risk register", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Evidence" }).click();
  await expect(page.getByText("Tracker · Glow Skincare", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /Prepare follow-up messages/ }).click();
  await expect(page.getByRole("button", { name: "Approve", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: /Analyze contractual obligations/ }).click();
  await expect(page.getByText("Run failed", { exact: true })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("sample-run-error.png") });
});

test("captures Phase 1A preview and empty states in both themes at each requested viewport", async ({ browser, page }) => {
  test.setTimeout(120_000);
  const directory = resolve("test-results/phase-1a/implementation");
  await mkdir(directory, { recursive: true });
  const viewports = [{ width: 1440, height: 900 }, { width: 1280, height: 800 }, { width: 768, height: 1024 }, { width: 390, height: 844 }];
  await signIn(page);
  const fixtureSession = await page.context().storageState();
  for (const colorScheme of ["light", "dark"] as const) {
    for (const viewport of viewports) {
      const context = await browser.newContext({ baseURL: "http://127.0.0.1:3210", viewport, colorScheme, storageState: fixtureSession });
      try {
        const view = await context.newPage();
        for (const [slug, previewPath, productionPath] of [
          ["overview", "/preview/overview", bloom],
          ["command", "/preview/command-center", bloom + "/command-center"],
        ] as const) {
          for (const [kind, path] of [["preview", previewPath], ["empty", productionPath]] as const) {
            await view.goto(path);
            await expect(view.getByRole("heading", { name: slug === "overview" ? "Bloom Media · Operations HQ" : "Command Center" })).toBeVisible();
            await view.evaluate(() => document.fonts.ready);
            await expect(view.locator(".product-sidebar")).toHaveCSS("width", viewport.width > 900 ? "228px" : "56px");
            const overflow = await view.locator("main").evaluate((element) => element.scrollWidth > element.clientWidth);
            expect(overflow, `${kind} ${slug}, ${viewport.width}px`).toBe(false);
            await view.screenshot({ path: resolve(directory, `${kind}-${slug}-${colorScheme}-${viewport.width}x${viewport.height}.png`) });
          }
        }
      } finally {
        await context.close();
      }
    }
  }
});

import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

function contrast(first: string, second: string) {
  const luminance = (color: string) => {
    const channels = (color.match(/\d+\.?\d*/g) ?? []).slice(0, 3).map(Number);
    const weights = [0.2126, 0.7152, 0.0722];
    return channels.reduce((sum, channel, index) => {
      const srgb = channel / 255;
      const linear = srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
      return sum + linear * weights[index];
    }, 0);
  };
  const luminances = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (luminances[0] + 0.05) / (luminances[1] + 0.05);
}

async function checkPrimaryActionContrast(page: Page) {
  const { ink, surface } = await page.getByRole("link", { name: "View execution history" }).evaluate((element) => {
    const styles = getComputedStyle(element);
    return { ink: styles.color, surface: styles.backgroundColor };
  });
  expect(contrast(ink, surface)).toBeGreaterThanOrEqual(4.5);
}

async function signIn(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email address").fill("owner@example.test");
  await page.getByLabel("Password", { exact: true }).fill("fixture-local-access");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Your workspaces" })).toBeVisible();
}

test("requires a verified session and ignores destinations supplied to the callback", async ({ page, request }) => {
  await page.goto("/workspaces/11111111-1111-4111-8111-111111111111");
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
  await page.screenshot({ path: test.info().outputPath("login-desktop-light.png"), fullPage: true });

  const callback = await request.get("/auth/callback?next=https://example.test", { maxRedirects: 0 });
  expect(callback.status()).toBe(303);
  expect(callback.headers().location).toBe("http://127.0.0.1:3210/login?notice=confirmation");
});

test("registers and returns a clear confirmation state", async ({ page }) => {
  await page.goto("/register");
  await page.getByLabel("Email address").fill("new-user@example.test");
  await page.getByLabel("Password", { exact: true }).fill("fixture-local-register");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("status")).toContainText("Check your email");
  await page.goto("/auth/callback?code=browser-fixture-code&next=https://example.test");
  await expect(page.getByRole("heading", { name: "Your workspaces" })).toBeVisible();
});

test("signs in, switches workspace, denies an unavailable tenant and signs out", async ({ page }) => {
  await signIn(page);
  await page.getByRole("link", { name: "Bloom Media", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Bloom Media · Operations HQ", exact: true })).toBeVisible();

  await checkPrimaryActionContrast(page);
  const desktop = page.viewportSize();
  await page.screenshot({ path: test.info().outputPath("workspace-desktop-light.png"), fullPage: true });
  await page.setViewportSize({ width: 820, height: 1024 });
  await page.screenshot({ path: test.info().outputPath("workspace-tablet-light.png"), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: test.info().outputPath("workspace-mobile-light.png"), fullPage: true });
  expect(await page.locator("body").evaluate((body) => body.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByRole("button", { name: "Toggle light and dark theme" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await checkPrimaryActionContrast(page);
  await page.screenshot({ path: test.info().outputPath("workspace-mobile-dark.png"), fullPage: true });
  if (desktop) {
    await page.setViewportSize(desktop);
    await page.screenshot({ path: test.info().outputPath("workspace-desktop-dark.png"), fullPage: true });
  }

  await page.getByRole("button", { name: "Workspace", exact: true }).click();
  await page.getByRole("link", { name: "Cedar Studio", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Cedar Studio · Operations HQ", exact: true })).toBeVisible();

  await page.goto("/workspaces/44444444-4444-4444-8444-444444444444");
  await expect(page.getByRole("heading", { name: "Page unavailable" })).toBeVisible();

  await page.goto("/workspaces");
  await page.getByRole("button", { name: "Account", exact: true }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login\?notice=signed-out$/);
  await page.goto("/workspaces");
  await expect(page).toHaveURL(/\/login$/);
});

test("creates a workspace and opens the owner team controls", async ({ page }) => {
  await signIn(page);
  await page.getByLabel("Workspace name").fill("Harbor House");
  await page.getByRole("button", { name: "Create workspace", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Harbor House · Operations HQ" })).toBeVisible();
  await page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "Settings" }).click();
  await expect(page.getByText("Granted", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Manage team" }).click();
  await expect(page.getByRole("heading", { name: "Active members" })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Grant finance permission" })).toBeVisible();
  await page.getByLabel("Account ID").fill("d09959c0-42fd-4a94-bde3-9de94b3e530d");
  await page.getByRole("button", { name: "Save membership" }).click();
  const memberForm = page.getByRole("region", { name: "Add or update a member" });
  await expect(memberForm.getByRole("alert")).toHaveText("The workspace owner's membership cannot be changed.");
  await page.screenshot({ path: test.info().outputPath("team-desktop-light.png"), fullPage: true });
});

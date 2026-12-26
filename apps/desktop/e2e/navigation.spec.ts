import { ASSISTANT_START_MS, expect, goToSection, openCommandPalette, SIDEBAR, startAssistant, test } from "./fixtures";

const START_PAGE_TITLE = "Choose what your assistant thinks with";

test.describe("Navigation", () => {
  test("opens every page in the sidebar", async ({ desktop: { page } }) => {
    const sidebar = page.getByRole("complementary");
    await expect(sidebar.getByRole("button", { name: "Doctor" })).toBeHidden();
    await sidebar.getByRole("button", { name: "More", exact: true }).click();
    for (const [group, items] of Object.entries(SIDEBAR)) {
      await expect(page.locator(`#nav-${group}`).getByRole("button")).toHaveText(items);
    }
    for (const item of [...Object.values(SIDEBAR).flat(), "Settings"]) {
      await goToSection(page, item);
      const title = item === "Home" ? START_PAGE_TITLE : item;
      await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
    }
  });

  test("the start page leads to the other pages", async ({ desktop: { page } }) => {
    for (const [tile, title] of [
      ["Choose your AI", "AI provider"],
      ["Chat apps", "Add chat app"],
      ["Automations", "Automations"],
      ["Skills", "Skills"],
      ["AI provider", "AI provider"],
      ["Permissions", "Permissions"],
    ]) {
      await goToSection(page, "Home");
      await page.getByRole("main").getByRole("button", { name: tile }).click();
      await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
    }
  });

  test("the command palette finds a page and opens it", async ({ desktop: { page } }) => {
    await openCommandPalette(page);
    await page.keyboard.type("diagnose");
    await expect(page.getByRole("option")).toHaveText([/Doctor/]);
    await page.keyboard.press("Enter");
    await expect(page.getByPlaceholder("Search pages and actions…")).toBeHidden();
    await expect(page.getByRole("heading", { name: "Doctor", exact: true })).toBeVisible();
  });

  test("pages that need the assistant fill once it runs", async ({ desktop: { page } }) => {
    test.setTimeout(ASSISTANT_START_MS + 120_000);
    const pages = {
      Skills: page.getByText(/^\d+ of \d+ ready$/),
      Plugins: page.getByText(/^\d+ of \d+ turned on$/),
      "Connected apps": page.getByRole("heading", { name: "Apps you can connect" }),
      Browser: page.getByText("Sign in to websites"),
    };
    const needsAssistant = page.getByText("Start your assistant to use this page.");
    for (const item of Object.keys(pages)) {
      await goToSection(page, item);
      await expect(needsAssistant).toBeVisible();
    }
    await startAssistant(page);
    for (const [item, content] of Object.entries(pages)) {
      await goToSection(page, item);
      await expect(content).toBeVisible({ timeout: 30_000 });
      await expect(needsAssistant).toBeHidden();
    }
  });
});

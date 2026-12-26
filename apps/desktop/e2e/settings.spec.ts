import { expect, goToSection, test } from "./fixtures";

test.describe("Settings", () => {
  test("keeps a changed setting and the language", async ({ desktop }) => {
    await goToSection(desktop.page, "Settings");
    const updates = desktop.page.getByRole("switch", { name: "Look for updates automatically" });
    await expect(updates).toBeChecked();
    await updates.click();
    await expect(updates).not.toBeChecked();
    await desktop.page.getByLabel("Language", { exact: true }).selectOption("Deutsch");
    await expect(desktop.page.getByRole("heading", { name: "Einstellungen", exact: true })).toBeVisible();

    await desktop.page.getByLabel("Sprache", { exact: true }).selectOption("English");
    await desktop.relaunch();
    await goToSection(desktop.page, "Settings");
    await expect(
      desktop.page.getByRole("switch", { name: "Look for updates automatically" }),
    ).not.toBeChecked();
  });

  test("switches to the dark theme and stays there", async ({ desktop }) => {
    const root = () => desktop.page.locator("html");
    const theme = (name: string) =>
      desktop.page.getByRole("radiogroup", { name: "Appearance" }).getByRole("radio", { name, exact: true });
    await goToSection(desktop.page, "Settings");
    await theme("Light").click();
    await expect(root()).not.toHaveClass(/dark/);
    await theme("Dark").click();
    await expect(root()).toHaveClass(/dark/);
    await desktop.relaunch();
    await goToSection(desktop.page, "Settings");
    await expect(theme("Dark")).toBeChecked();
    await expect(root()).toHaveClass(/dark/);
  });

  test("has a switch only for what this build can do", async ({ desktop: { page } }) => {
    await goToSection(page, "Settings");
    await expect(page.getByRole("switch")).toHaveCount(3);
    for (const name of ["Start with the computer", "Keep running when the window is closed", "Look for updates automatically"]) {
      await expect(page.getByRole("switch", { name })).toBeVisible();
    }
  });
});

test.describe("Updates", () => {
  test("announces a new version until the user says later", async ({ desktop: { app, page } }) => {
    const banner = page.getByText("OpenClaw Easy v2099.1.1 is available");
    await expect(banner).toBeHidden();
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0].webContents.send("app:update-available", {
        hasUpdate: true,
        latestVersion: "2099.1.1",
        releaseDate: "2099-01-01",
      });
    });
    await expect(banner).toBeVisible();
    await page.getByRole("button", { name: "Later" }).click();
    await expect(banner).toBeHidden();
  });

  test.describe("after an update", () => {
    test.use({ desktopSettings: { lastSeenWhatsNewVersion: "2026.1.1" } });

    test("shows once what is new", async ({ desktop }) => {
      const news = () => desktop.page.getByRole("dialog", { name: "What's new" });
      await expect(news()).toBeVisible();
      await desktop.page.getByRole("button", { name: "Continue" }).click();
      await expect(news()).toBeHidden();
      await desktop.relaunch();
      await expect(news()).toBeHidden();
    });
  });
});

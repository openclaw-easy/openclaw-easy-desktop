import type { Locator, Page } from "@playwright/test";
import { expect, goToSection, test } from "./fixtures";

/** Open a new file and type into it. */
async function writeWithoutSaving(page: Page): Promise<Locator> {
  await goToSection(page, "Files");
  await page.getByRole("button", { name: "New file" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name", { exact: true }).fill("Recipes");
  await dialog.getByRole("button", { name: "Create" }).click();
  await page.getByRole("list", { name: "Files" }).getByRole("button", { name: /^RECIPES\.md/ }).click();
  const text = page.getByRole("textbox", { name: "RECIPES.md" });
  await text.fill("Pancakes");
  return text;
}

test("Files asks before another page discards unsaved text", async ({ desktop: { page } }) => {
  const text = await writeWithoutSaving(page);
  const dialog = page.getByRole("dialog");

  await goToSection(page, "Home");
  await expect(dialog.getByRole("heading", { name: "Discard your changes?" })).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(text).toHaveValue("Pancakes");

  await goToSection(page, "Home");
  await dialog.getByRole("button", { name: "Discard" }).click();
  await expect(page.getByRole("heading", { name: "What you can set up" })).toBeVisible();
});

test("asks before an update discards unsaved text", async ({ desktop: { app, page } }) => {
  await app.evaluate(({ BrowserWindow }) => {
    const { webContents } = BrowserWindow.getAllWindows()[0];
    webContents.send("app:update-available", { hasUpdate: true, latestVersion: "2099.1.1", releaseDate: "2099-01-01" });
    webContents.send("app:update-downloaded", { version: "2099.1.1" });
  });
  const text = await writeWithoutSaving(page);
  await page.getByRole("button", { name: "Restart to install" }).click();
  const dialog = page.getByRole("dialog", { name: "Discard your changes?" });
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(text).toHaveValue("Pancakes");

  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Restart to install" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: "Restart to install" })).toBeHidden();
});

test.describe("when closing the window ends it", () => {
  test.use({ desktopSettings: { minimizeToTray: false } });

  test("asks before closing or quitting discards unsaved text", async ({ desktop: { app, page } }) => {
    const text = await writeWithoutSaving(page);
    const dialog = page.getByRole("dialog", { name: "Discard your changes?" });

    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(text).toHaveValue("Pancakes");

    await app.evaluate(({ app }) => app.quit());
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(text).toHaveValue("Pancakes");

    await app.evaluate(({ app }) => app.quit());
    const ended = app.waitForEvent("close");
    await dialog.getByRole("button", { name: "Discard" }).click();
    await ended;
  });
});

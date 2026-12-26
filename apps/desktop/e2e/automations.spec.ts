import { ASSISTANT_START_MS, expect, goToSection, startAssistant, test } from "./fixtures";

test.describe("Automations", () => {
  test("puts an example into the chat", async ({ desktop: { page } }) => {
    await goToSection(page, "Automations");
    const example = "Remind me tomorrow at 9 to call the dentist.";
    await page.getByRole("button", { name: example }).click();
    await expect(page.getByRole("heading", { name: "Chat", exact: true })).toBeVisible();
    await expect(page.locator("textarea")).toHaveValue(example);
  });

  test("creates, turns off and deletes an automation", async ({ desktop: { page } }) => {
    test.setTimeout(ASSISTANT_START_MS + 120_000);
    await startAssistant(page);
    await goToSection(page, "Automations");
    await expect(page.getByText("No automations yet")).toBeVisible({ timeout: 30_000 });

    await page.getByRole("button", { name: "New automation" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Create" }).click();
    const what = dialog.getByLabel("What should it do?");
    await expect(what).toHaveAccessibleDescription("Write what it should do.");
    await expect(what).toBeFocused();
    await what.fill("Water the plants");
    await dialog.getByLabel("When?").selectOption({ label: "Every day" });
    await dialog.getByLabel("Time").fill("07:30");
    await dialog.getByLabel("Send the result to").selectOption({ label: "Nobody, just show it on this page" });
    await dialog.getByLabel("Name (optional)").fill("Plants");
    await dialog.getByRole("button", { name: "Create" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText("Water the plants")).toBeVisible();

    const plants = page.getByRole("switch", { name: "Plants" });
    await expect(plants).toBeChecked();
    await plants.click();
    await expect(plants).not.toBeChecked();
    await page.getByRole("button", { name: "Show details and results: Plants" }).click();
    await page.getByRole("button", { name: "Delete: Plants" }).click();
    await dialog.getByRole("button", { name: "Delete" }).click();
    await expect(page.getByText("No automations yet")).toBeVisible();
  });
});

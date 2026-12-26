import { ASSISTANT_START_MS, expect, goToSection, startAssistant, test } from "./fixtures";

test.describe("Permissions", () => {
  test("changes what happens when the assistant wants to run a command", async ({ desktop: { page } }) => {
    test.setTimeout(ASSISTANT_START_MS + 120_000);
    const choices = page.getByRole("radiogroup", { name: "Running commands on this computer" }).getByRole("radio");
    await goToSection(page, "Permissions");
    await expect(page.getByText("Start your assistant to see and change this setting.")).toBeVisible();
    await expect(choices).toHaveCount(0);
    await startAssistant(page);

    await goToSection(page, "Permissions");
    await expect(choices).toHaveCount(4, { timeout: 30_000 });
    const never = choices.and(page.getByRole("radio", { name: "Never run commands" }));
    await expect(never).toBeEnabled({ timeout: 30_000 });
    await expect(never).not.toBeChecked();
    await never.click();
    await expect(never).toBeChecked();

    await page.reload();
    await goToSection(page, "Permissions");
    await expect(never).toBeChecked({ timeout: 30_000 });
  });
});

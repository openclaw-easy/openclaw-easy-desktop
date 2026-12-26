import { ASSISTANT_START_MS, expect, goToSection, startAssistant } from "./fixtures";
import { saveOwnKey, test } from "./stand-in-ai";

test.describe("Agents", () => {
  test("creates an agent, changes its model and deletes it", async ({ desktop: { page } }) => {
    test.setTimeout(ASSISTANT_START_MS + 180_000);
    await saveOwnKey(page);

    await goToSection(page, "Agents");
    const change = (agent: string) => page.getByRole("button", { name: `Change: ${agent}` });
    await expect(change("main")).toBeVisible();
    await expect(page.getByRole("button", { name: "New agent" })).toBeDisabled();
    await startAssistant(page);

    await goToSection(page, "Agents");
    await page.getByRole("button", { name: "New agent" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name", { exact: true }).fill("helper");
    await dialog.getByRole("button", { name: "Create" }).click();
    const saved = page.getByText("Saved. It applies from the next message.");
    await expect(saved).toBeVisible({ timeout: 60_000 });
    await expect(saved).toBeHidden();

    await change("helper").click();
    await expect(dialog.getByRole("heading", { name: "Change “helper”" })).toBeVisible();
    const model = dialog.getByLabel("AI model", { exact: true });
    await model.selectOption({ label: "GPT-6.3 Astra" });
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(saved).toBeVisible({ timeout: 60_000 });
    await change("helper").click();
    await expect(model.locator("option:checked")).toHaveText("GPT-6.3 Astra");
    await dialog.getByRole("button", { name: "Cancel" }).click();

    await page.getByRole("button", { name: "Delete: helper" }).click();
    await dialog.getByRole("button", { name: "Delete" }).click();
    await expect(change("helper")).toBeHidden({ timeout: 60_000 });
    await expect(change("main")).toBeVisible();
  });
});

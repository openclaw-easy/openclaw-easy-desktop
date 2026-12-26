import { ASSISTANT_START_MS, expect, goToSection, startAssistant } from "./fixtures";
import { GOOD_KEY, saveOwnKey, test } from "./stand-in-ai";

test.describe("AI provider", () => {
  test("offers three ways to connect an AI, and chooses none by itself", async ({ desktop: { page } }) => {
    await goToSection(page, "AI provider");
    const ways = page.getByRole("main").locator("section > button[aria-expanded]");
    await expect(ways).toContainText(["An account you already have", "Your own API key", "A model on this computer"]);
    await expect(ways).toHaveCount(3);
    await expect(page.getByText("In use")).toBeHidden();
  });

  test("offers models of every provider, and any other by its name", async ({ desktop: { page } }) => {
    await goToSection(page, "AI provider");
    await page.getByRole("button", { name: "Your own API key" }).click();
    const providers = page.getByRole("radiogroup", { name: "Provider" }).getByRole("radio");
    await expect(providers).toHaveText(["Google", "OpenAI", "OpenRouter", "xAI", "Venice AI"]);
    const model = page.getByLabel("Model", { exact: true });
    const offered = new Set<string>();
    for (const provider of await providers.all()) {
      await provider.click();
      await expect(model.locator("option").last()).toHaveText("Another model…");
      expect(await model.locator("option").count()).toBeGreaterThan(1);
      offered.add((await model.locator("option").allTextContents()).join());
    }
    expect(offered.size).toBe(await providers.count());
    await model.selectOption("Another model…");
    await expect(page.getByLabel("Name of the model")).toBeEditable();
  });

  test("keeps an own key", async ({ desktop }) => {
    await saveOwnKey(desktop.page, "GPT-6.3 Astra");

    await desktop.relaunch();
    await goToSection(desktop.page, "AI provider");
    await expect(desktop.page.getByRole("button", { name: /^Your own API key.*In use$/ })).toBeVisible();
    await expect(desktop.page.getByLabel("Key", { exact: true })).toHaveValue(GOOD_KEY);
    await expect(desktop.page.getByLabel("Model", { exact: true })).toHaveValue("gpt-6.3-astra");
  });

  test("says whether the provider accepts the key", async ({ desktop: { page } }) => {
    test.setTimeout(ASSISTANT_START_MS + 180_000);
    await startAssistant(page);
    await goToSection(page, "AI provider");
    await page.getByRole("button", { name: "Your own API key" }).click();

    await page.getByLabel("Key", { exact: true }).fill("sk-refused-key");
    await page.getByRole("button", { name: "Save and test" }).click();
    await expect(page.getByRole("alert")).toContainText("OpenAI did not accept this", { timeout: 90_000 });

    await page.getByLabel("Key", { exact: true }).fill(GOOD_KEY);
    await page.getByRole("button", { name: "Save and test" }).click();
    await expect(page.getByText("It works. Your assistant has answered.")).toBeVisible({ timeout: 90_000 });
  });
});

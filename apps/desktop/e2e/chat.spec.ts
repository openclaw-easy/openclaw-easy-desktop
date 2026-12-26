import { ASSISTANT_START_MS, connectedChat, expect, goToSection, startAssistant } from "./fixtures";
import { ANSWER, saveOwnKey, test } from "./stand-in-ai";

test.describe("Chat", () => {
  test("sends a message, shows the answer and remembers both", async ({ desktop: { page } }) => {
    test.setTimeout(ASSISTANT_START_MS + 180_000);
    await saveOwnKey(page);
    await startAssistant(page);

    await goToSection(page, "Chat");
    const message = connectedChat(page);
    await expect(message).toBeVisible({ timeout: 60_000 });
    await message.fill("Hello, are you there?");
    await message.press("Enter");
    await expect(message).toHaveValue("");
    await expect(page.getByText("Hello, are you there?")).toBeVisible();
    await expect(page.getByText(ANSWER)).toBeVisible({ timeout: 90_000 });

    await page.reload();
    await goToSection(page, "Chat");
    await expect(page.getByText("Hello, are you there?")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(ANSWER)).toBeVisible();

    await goToSection(page, "Activity");
    await expect(page.getByText("Answered a message").first()).toBeVisible();
    await goToSection(page, "Conversations");
    await expect(page.getByRole("main").getByText("Main conversation")).toBeVisible();
  });
});

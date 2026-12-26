import { ASSISTANT_START_MS, expect, goToSection, test } from "./fixtures";

const CHAT_APPS = ["WhatsApp", "Weixin (WeChat)", "Telegram", "Discord", "Slack", "Feishu", "LINE"];

test.describe("Channels", () => {
  test("offers the setup of every chat app", async ({ desktop: { page } }) => {
    await goToSection(page, "Add chat app");
    await expect(page.getByRole("button", { name: /^Set up / })).toHaveCount(CHAT_APPS.length);
    const dialog = page.getByRole("dialog");
    for (const name of CHAT_APPS) {
      await page.getByRole("button", { name: `Set up ${name}` }).click();
      await expect(dialog.getByRole("heading").first()).toContainText(name);
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
    }
  });

  test("refuses a Telegram token in the wrong form", async ({ desktop: { page } }) => {
    await goToSection(page, "Add chat app");
    await page.getByRole("button", { name: "Set up Telegram" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Bot token").fill("not a token");
    await page.keyboard.press("Tab");
    await expect(dialog.getByText("This does not look right.")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Connect" })).toBeDisabled();
  });

  test("connects a Telegram bot", async ({ desktop: { page } }) => {
    const token = process.env.OPENCLAW_E2E_TELEGRAM_TOKEN;
    test.skip(!token, "Needs OPENCLAW_E2E_TELEGRAM_TOKEN with a BotFather token");
    await goToSection(page, "Add chat app");
    await page.getByRole("button", { name: "Set up Telegram" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Bot token").fill(token!);
    await dialog.getByRole("button", { name: "Connect" }).click();
    await expect(dialog).toBeHidden({ timeout: 20_000 });
    await expect(page.getByRole("heading", { name: "Telegram" })).toBeVisible();
  });

  test("shows a WhatsApp code to scan", async ({ desktop: { page } }) => {
    test.skip(!process.env.OPENCLAW_E2E_WHATSAPP, "Needs OPENCLAW_E2E_WHATSAPP=1 and the internet");
    test.setTimeout(ASSISTANT_START_MS + 120_000);
    await goToSection(page, "Add chat app");
    await page.getByRole("button", { name: "Set up WhatsApp" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Start assistant" }).click();
    await dialog.getByRole("button", { name: /separate number/i }).click({ timeout: ASSISTANT_START_MS });
    await expect(dialog.getByRole("img", { name: /QR code/ })).toBeVisible({ timeout: 60_000 });
  });
});

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ASSISTANT_START_MS, connectedChat, expect, goToSection, startAssistant, test } from "./fixtures";

test.describe("Gateway lifecycle", () => {
  test("starts the assistant, connects the chat, and stops again", async ({ desktop, home }) => {
    test.setTimeout(300_000);
    const { page } = desktop;
    const status = page.getByRole("complementary").getByRole("status");
    await expect(status).toHaveText("Assistant is off");
    await goToSection(page, "Chat");
    await expect(connectedChat(page)).toBeHidden();

    await startAssistant(page);
    const { gateway } = JSON.parse(await readFile(join(home, ".openclaw", "openclaw.json"), "utf8"));
    await expect(page.getByText(`Port ${gateway.port}`)).toBeVisible({ timeout: 1_000 });
    await goToSection(page, "Chat");
    await expect(connectedChat(page)).toBeVisible({ timeout: 60_000 });
    await expect(status).toHaveText("Assistant is on");

    await goToSection(page, "Home");
    await page.getByRole("button", { name: "Stop assistant" }).click();
    await expect(page.getByRole("button", { name: "Start assistant" })).toBeVisible({ timeout: 30_000 });
    await expect(status).toHaveText("Assistant is off");
    await goToSection(page, "Chat");
    await expect(connectedChat(page)).toBeHidden();
  });

  test("brings the assistant back with the app, but only if it was on", async ({ desktop }) => {
    test.setTimeout(2 * ASSISTANT_START_MS + 120_000);
    await startAssistant(desktop.page);

    await desktop.relaunch();
    const stop = desktop.page.getByRole("button", { name: "Stop assistant" });
    await expect(stop).toBeVisible({ timeout: ASSISTANT_START_MS });
    await stop.click();
    await expect(desktop.page.getByRole("button", { name: "Start assistant" })).toBeVisible({ timeout: 30_000 });

    await desktop.relaunch();
    const launch = desktop.page.getByRole("button", { name: "Start assistant" });
    await expect(launch).toBeVisible();
    await desktop.page.waitForTimeout(5_000);
    await expect(launch).toBeVisible();
  });
});

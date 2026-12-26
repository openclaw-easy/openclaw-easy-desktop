import { ASSISTANT_START_MS, connectedChat, expect, expectDoctorFindsNoProblem, goToSection, startAssistant, test } from "./fixtures";

// The app in /Applications with the OpenClaw and the Node that it brings along.
// Only on request: it is the user's own app, and it applies "Start with the
// computer" from the empty test settings, so open it normally once afterwards.
test.use({ installedApp: "/Applications/Openclaw Easy.app/Contents/MacOS/Openclaw Easy" });
test.skip(!process.env.OPENCLAW_E2E_INSTALLED_APP, "Needs OPENCLAW_E2E_INSTALLED_APP=1 and the app in /Applications");

test("the installed app starts its assistant and finds no problem", async ({ desktop: { page } }) => {
  test.setTimeout(2 * ASSISTANT_START_MS + 240_000);
  await startAssistant(page);
  await goToSection(page, "Chat");
  await expect(connectedChat(page)).toBeVisible({ timeout: 60_000 });
  await expectDoctorFindsNoProblem(page);
});

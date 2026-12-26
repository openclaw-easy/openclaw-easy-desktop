import { expect, goToSection, test } from "./fixtures";

test("offers more models when Ollama is installed", async ({ desktop: { page } }) => {
  test.skip(!process.env.OPENCLAW_E2E_OLLAMA, "Needs OPENCLAW_E2E_OLLAMA=1 and Ollama");
  await goToSection(page, "Local models");
  await expect(page.getByRole("heading", { name: "Another model" })).toBeVisible();
});

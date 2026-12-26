import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";
import { test, expect } from "./fixtures";

test("starts with the test's own home folder", async ({ desktop, home }) => {
  const folders = await desktop.app.evaluate(({ app }) => ({
    home: app.getPath("home"),
    userData: app.getPath("userData"),
    logs: app.getPath("logs"),
  }));
  for (const [name, folder] of Object.entries(folders)) expect(folder, name).toContain(home);
  await expect(desktop.page.getByRole("button", { name: "Start assistant" })).toBeVisible();
});

test("does not find an OpenClaw that is installed on this computer", async ({ desktop }) => {
  const path = await desktop.app.evaluate(() => process.env.PATH ?? "");
  expect(path.split(delimiter).filter((folder) => existsSync(join(folder, "openclaw")))).toEqual([]);
});

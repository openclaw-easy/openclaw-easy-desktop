import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import {
  _electron,
  expect,
  test as base,
  type ElectronApplication,
  type Page,
} from "@playwright/test";

/** A first start sets up all of OpenClaw's data. */
export const ASSISTANT_START_MS = 180_000;

export interface Desktop {
  app: ElectronApplication;
  page: Page;
  /** Close the app and open it again with the same home folder. */
  relaunch(): Promise<void>;
}

interface Fixtures {
  /** Added to the settings that the assistant starts with. */
  openclawConfig: Record<string, unknown>;
  /** Added to the settings that the app starts with. */
  desktopSettings: Record<string, unknown>;
  /** Test this packaged app instead of `out/`. */
  installedApp: string | undefined;
  /** Stands in for the home folder of the user, so that a test never meets their own OpenClaw. */
  home: string;
  /** The app. Its test also fails when the page reports an error. */
  desktop: Desktop;
}

export const test = base.extend<Fixtures>({
  openclawConfig: [{}, { option: true }],
  desktopSettings: [{}, { option: true }],
  installedApp: [undefined, { option: true }],

  home: async ({ openclawConfig, desktopSettings }, use) => {
    const home = await mkdtemp(join(tmpdir(), "openclaw-e2e-"));
    const settings = {
      "openclaw.json": { gateway: { mode: "local", port: await freePort() }, ...openclawConfig },
      "desktop-settings.json": { language: "en", ...desktopSettings },
    };
    await mkdir(join(home, ".openclaw"));
    for (const [name, content] of Object.entries(settings)) {
      await writeFile(join(home, ".openclaw", name), JSON.stringify(content));
    }
    await use(home);
    await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  },

  desktop: async ({ home, installedApp, headless }, use) => {
    const errors: string[] = [];
    const open = () => launch(home, { errors, installedApp, hidden: headless !== false });
    const desktop: Desktop = {
      ...(await open()),
      async relaunch() {
        await desktop.app.close();
        Object.assign(desktop, await open());
      },
    };
    await use(desktop);
    await desktop.app.close();
    expect(errors, "errors reported by the page").toEqual([]);
  },
});

export { expect };

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function launch(
  home: string,
  { errors, installedApp, hidden }: { errors: string[]; installedApp?: string; hidden: boolean },
) {
  const setup = ["-r", join(__dirname, "electron-setup.cjs"), "."];
  const app = await _electron.launch({
    executablePath: installedApp,
    args: [
      ...(installedApp ? [] : setup),
      `--user-data-dir=${join(home, "electron")}`,
      "--no-sandbox",
      "--disable-gpu-sandbox",
    ],
    env: {
      ...inheritedEnv(),
      PATH: pathWithoutOpenClaw(),
      HOME: home,
      CFFIXED_USER_HOME: home,
      USERPROFILE: home,
      TMPDIR: home,
      OPENCLAW_STATE_DIR: join(home, ".openclaw"),
      // The name of OpenClaw's background service follows the profile, not the
      // home folder: without one, stop and restart reach the user's own service.
      OPENCLAW_PROFILE: "e2e",
      ...(hidden ? { OPENCLAW_E2E_HIDDEN: "1" } : {}),
    },
    timeout: 60_000,
  });
  try {
    return { app, page: await openPage(app, errors) };
  } catch (error) {
    await app.close();
    throw error;
  }
}

async function openPage(app: ElectronApplication, errors: string[]): Promise<Page> {
  const page = await app.firstWindow();
  page.on("console", (message) => {
    const report = `${message.text()} (${message.location().url})`;
    if (message.type() === "error" && !EXPECTED_ERRORS.some((known) => known.test(report))) errors.push(report);
  });
  page.on("pageerror", (error) => errors.push(String(error)));
  await expect(page.getByRole("button", { name: "Collapse sidebar" })).toBeVisible({ timeout: 30_000 });
  return page;
}

/** Without the user's own OpenClaw settings, and without keys that the assistant would use. */
function inheritedEnv(): Record<string, string> {
  return Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] =>
        entry[1] !== undefined && !/^OPENCLAW_|_(API_KEY|TOKEN)$/i.test(entry[0]),
    ),
  );
}

/** The app prefers an installed OpenClaw, but the tests are about the one in this repository. */
function pathWithoutOpenClaw(): string {
  const folders = (process.env.PATH ?? "").split(delimiter);
  return folders.filter((folder) => !["openclaw", "openclaw.cmd"].some((name) => existsSync(join(folder, name)))).join(delimiter);
}

const EXPECTED_ERRORS = [
  // The page looks for the assistant before it runs.
  /WebSocket connection to 'ws:\/\/localhost:\d+\/' failed/,
  // This computer may be offline.
  /^Failed to load resource: net::\S+ \(https:/,
];

/** The sidebar in English, without the chat apps that appear once they are connected. `more` is closed at first. */
export const SIDEBAR = {
  main: ["Home", "Chat", "Conversations", "Automations"],
  chatApps: ["Add chat app", "Who can write"],
  assistant: ["AI provider", "Skills", "Memory", "Connected apps", "Browser", "Permissions"],
  more: ["Agents", "Files", "Local models", "Plugins", "Activity", "Doctor"],
};

export async function goToSection(page: Page, item: string): Promise<void> {
  const sidebar = page.getByRole("complementary");
  if (SIDEBAR.more.includes(item)) {
    const closed = sidebar.getByRole("button", { name: "More", exact: true, expanded: false });
    if (await closed.count()) await closed.click();
  }
  await sidebar.getByRole("button", { name: item, exact: true }).click();
}

export async function startAssistant(page: Page): Promise<void> {
  await goToSection(page, "Home");
  await page.getByRole("button", { name: "Start assistant" }).click();
  await expect(page.getByRole("button", { name: "Stop assistant" })).toBeVisible({
    timeout: ASSISTANT_START_MS,
  });
}

/** The field of the chat, which says this only while the chat is connected. */
export function connectedChat(page: Page) {
  return page.getByPlaceholder("Write a message…");
}

export async function openCommandPalette(page: Page): Promise<void> {
  await page.keyboard.press("ControlOrMeta+K");
  await expect(page.getByPlaceholder("Search pages and actions…")).toBeVisible();
}

/** Warnings are allowed: they also cover this computer's Node and an outdated `dist/`. */
export async function expectDoctorFindsNoProblem(page: Page): Promise<void> {
  await goToSection(page, "Doctor");
  await page.getByRole("button", { name: "Check now" }).click();
  const report = page.getByTestId("doctor-output");
  await expect(report.getByRole("status")).toContainText("Checking your assistant…");
  await expect(report.getByRole("status")).toContainText("No problems found", { timeout: 200_000 });
  // The hints are folded, but part of the text.
  await expect(report).not.toContainText(/could not run|failed to load|cannot find (module|package)/i);
}

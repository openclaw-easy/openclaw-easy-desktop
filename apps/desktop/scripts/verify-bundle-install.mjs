#!/usr/bin/env node
// Prove that a packaged OpenClaw payload works on a computer that has nothing else.
//
// Usage: <bundled node> verify-bundle-install.mjs <payload_dir> <bundled bun>
//
// Does what the app does on first launch, in a throw-away home folder: copy the
// payload, `bun install`, load every chat plugin and every plugin that is on by
// default, start the Gateway, wait until it says it has started, stop it cleanly, and
// run `doctor --fix`. Exits non-zero at the first failure.
// Both release workflows run this before anything is published.

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const START_TIMEOUT_MS = 300_000;
const STOP_TIMEOUT_MS = 60_000;

const [payloadArg, bunArg] = process.argv.slice(2);
if (!payloadArg || !bunArg) {
  console.error("Usage: verify-bundle-install.mjs <payload_dir> <bundled bun>");
  process.exit(2);
}
const payloadDir = path.resolve(payloadArg);
const bun = path.resolve(bunArg);
const scriptDir = path.dirname(fileURLToPath(import.meta.url));

const work = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "openclaw-bundle-"));
const installDir = path.join(work, "app");
const home = path.join(work, "home");
const env = {
  PATH: process.env.PATH,
  SystemRoot: process.env.SystemRoot,
  TEMP: process.env.TEMP,
  TMP: process.env.TMP,
  HOME: home,
  USERPROFILE: home,
  OPENCLAW_STATE_DIR: path.join(home, ".openclaw"),
  OPENCLAW_GATEWAY_HOST_LIFELINE: "stdin",
  OPENCLAW_NO_RESPAWN: "1",
  OPENCLAW_NO_AUTO_UPDATE: "1",
  OPENCLAW_DISABLE_BONJOUR: "1",
  // Doctor must not touch a Gateway service that this computer runs.
  OPENCLAW_SERVICE_REPAIR_POLICY: "external",
};

const step = (message) => console.log(`→ ${message}`);
const fail = (message) => {
  throw new Error(message);
};
const run = (command, args) => {
  const result = spawnSync(command, args, { cwd: installDir, env, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) fail(`${path.basename(command)} ${args[0]} exited with ${result.status}`);
};

function* filesUnder(dir, prefix = "") {
  for (const entry of fs.readdirSync(path.join(dir, prefix), { withFileTypes: true })) {
    const relative = path.join(prefix, entry.name);
    if (entry.isDirectory()) yield* filesUnder(dir, relative);
    else yield relative;
  }
}

/** Packages shipped in vendor/ carry our patches; the registry's copy would lack them. */
function checkVendoredPackages() {
  const { dependencies } = JSON.parse(fs.readFileSync(path.join(installDir, "package.json"), "utf8"));
  for (const [name, spec] of Object.entries(dependencies)) {
    if (!spec.startsWith("file:")) continue;
    const vendored = path.join(installDir, spec.slice("file:".length));
    for (const file of filesUnder(vendored)) {
      if (!fs.existsSync(path.join(installDir, "node_modules", name, file))) {
        fail(`${name} was installed without ${file}, which our copy in vendor/ has`);
      }
    }
  }
}

const freePort = () =>
  new Promise((resolve, reject) => {
    const server = net.createServer().once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

/** Runs the installed OpenClaw and returns what it printed. */
function openclaw(...args) {
  const { status, stdout, stderr, error } = spawnSync(process.execPath, ["openclaw.mjs", ...args], {
    cwd: installDir,
    env,
    encoding: "utf8",
    maxBuffer: 64 * 1024 ** 2,
  });
  if (error) throw error;
  if (status !== 0) {
    console.error(stdout + stderr);
    fail(`openclaw ${args.join(" ")} exited with ${status}`);
  }
  return stdout;
}

/** The Plugins page shows these to every user, and Doctor fails because of them. */
function checkDefaultPlugins() {
  const output = openclaw("plugins", "list", "--json");
  const { plugins } = JSON.parse(output.slice(output.indexOf("{")));
  const on = plugins.filter(({ enabled }) => enabled);
  const broken = on.filter(({ status }) => status !== "loaded");
  for (const { id, status, error } of broken) console.error(`  FAIL  ${id} (${status}): ${error}`);
  if (on.length === 0 || broken.length > 0) {
    fail(
      `${broken.length} of ${on.length} plugins that are on by default cannot load. Ship their packages, ` +
        "or add them to LEFT_OUT_PLUGINS in prepare-openclaw-bundle.mjs",
    );
  }
  console.log(`  all ${on.length} plugins that are on by default load`);
}

/** With an OpenAI model, for which OpenClaw would switch on Codex, and the app's setting against that. */
function repairSettings() {
  fs.writeFileSync(
    path.join(env.OPENCLAW_STATE_DIR, "openclaw.json"),
    JSON.stringify({
      gateway: { mode: "local", bind: "loopback", auth: { mode: "token", token: "only-for-this-check" } },
      agents: { defaults: { model: { primary: "openai/gpt-6.2-sol" } } },
      plugins: { entries: { codex: { enabled: false } } },
    }),
  );
  openclaw("doctor", "--fix", "--yes", "--non-interactive");
}

async function startAndStopGateway() {
  const port = await freePort();
  const gateway = spawn(
    process.execPath,
    ["openclaw.mjs", "gateway", "run", "--port", String(port), "--bind", "loopback", "--allow-unconfigured"],
    { cwd: installDir, env, stdio: ["pipe", "pipe", "pipe"] },
  );
  let output = "";
  for (const stream of [gateway.stdout, gateway.stderr]) {
    stream.on("data", (chunk) => {
      output = (output + chunk).slice(-20_000);
    });
  }
  const exited = new Promise((resolve) => gateway.once("exit", (code, signal) => resolve({ code, signal })));
  const giveUp = (message) => {
    gateway.kill("SIGKILL");
    console.error(output);
    fail(message);
  };

  const startedAt = Date.now();
  for (;;) {
    if (gateway.exitCode !== null || gateway.signalCode !== null) giveUp("the Gateway exited while starting");
    if (Date.now() - startedAt > START_TIMEOUT_MS) giveUp("the Gateway did not start in time");
    const status = await fetch(`http://127.0.0.1:${port}/startupz`)
      .then((response) => response.json())
      .then((body) => body.status)
      .catch(() => null);
    if (status === "started") break;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  console.log(`  started in ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);

  const stopRequestedAt = Date.now();
  gateway.stdin.end();
  const result = await Promise.race([
    exited,
    new Promise((resolve) => setTimeout(resolve, STOP_TIMEOUT_MS, null)),
  ]);
  if (!result) giveUp("the Gateway did not stop when asked");
  if (result.code !== 0) giveUp(`the Gateway stopped with code ${result.code}, signal ${result.signal}`);
  console.log(`  stopped cleanly in ${((Date.now() - stopRequestedAt) / 1000).toFixed(1)}s`);
}

let failed = false;
try {
  fs.mkdirSync(home, { recursive: true });
  step("Copying the payload and installing its packages as the app does");
  fs.cpSync(payloadDir, installDir, { recursive: true });
  run(bun, ["install", "--production", "--ignore-scripts", "--frozen-lockfile"]);
  checkVendoredPackages();
  step("Loading every bundled chat plugin");
  run(process.execPath, [path.join(scriptDir, "check-bundled-channels.mjs"), installDir]);
  step("Loading every plugin that is on by default");
  checkDefaultPlugins();
  step("Starting and stopping the Gateway");
  await startAndStopGateway();
  step("Repairing the settings with Doctor");
  repairSettings();
  console.log("✓ the payload installs, its plugins load, the Gateway starts and stops, and Doctor finds nothing broken");
} catch (error) {
  failed = true;
  console.error(`✗ ${error.message}`);
} finally {
  fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
process.exit(failed ? 1 : 0);

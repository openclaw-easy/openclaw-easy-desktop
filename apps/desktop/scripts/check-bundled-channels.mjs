#!/usr/bin/env node
// Load every bundled chat plugin from an INSTALLED payload and fail if one cannot load.
//
// Usage: <bundled node> check-bundled-channels.mjs <installed_payload_dir>
//
// `openclaw --version` never loads a plugin, and a plugin's index.js loads its
// real code only when a chat app is connected. So this asks each entry for its
// plugin, the way the Gateway does. Some packages are loaded later still, on the
// first message, so every package the plugin declares must be installed too.

import fs from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { isChannelPlugin, readBundledPlugins } from "./lib/plugin-runtime-deps.mjs";

const payloadDir = path.resolve(process.argv[2] ?? ".");
const LOADERS = ["loadChannelPlugin", "loadSetupPlugin", "loadChannelSecrets", "loadChannelOutbound"];

// Plugins import the plugin SDK as "openclaw/…", which the Gateway answers with its
// own files. Do the same, for both import and require.
const payloadExports = JSON.parse(fs.readFileSync(path.join(payloadDir, "package.json"), "utf8")).exports;
registerHooks({
  resolve(specifier, context, nextResolve) {
    const target = payloadExports[specifier.replace(/^openclaw(?=\/|$)/, ".")];
    const file = specifier.startsWith("openclaw") && (target?.default ?? target);
    if (!file) return nextResolve(specifier, context);
    return { url: pathToFileURL(path.join(payloadDir, file)).href, shortCircuit: true };
  },
});

async function loadPlugin({ id, dir, manifest }) {
  const missing = Object.keys(manifest.dependencies ?? {}).filter(
    (name) => !fs.existsSync(path.join(payloadDir, "node_modules", name)),
  );
  if (missing.length > 0) throw new Error(`packages not installed: ${missing.join(", ")}`);

  const { extensions = [], setupEntry } = manifest.openclaw;
  const loaded = [];
  for (const entry of [...extensions, setupEntry].filter(Boolean)) {
    const module = await import(pathToFileURL(path.join(dir, entry)).href);
    for (const loader of LOADERS) {
      if (typeof module.default?.[loader] !== "function") continue;
      if (!module.default[loader]()) throw new Error(`${entry}: ${loader}() returned nothing`);
      loaded.push(loader);
    }
  }
  if (!loaded.some((loader) => loader === "loadChannelPlugin" || loader === "loadSetupPlugin")) {
    throw new Error(`${id} has no entry that loads a chat plugin`);
  }
}

const plugins = readBundledPlugins(path.join(payloadDir, "dist", "extensions")).filter(isChannelPlugin);
const failed = [];
for (const plugin of plugins) {
  try {
    await loadPlugin(plugin);
    console.log(`  ok    ${plugin.id}`);
  } catch (error) {
    failed.push(plugin.id);
    console.error(`  FAIL  ${plugin.id}: ${String(error?.message ?? error).split("\n")[0]}`);
  }
}
if (plugins.length === 0 || failed.length > 0) {
  console.error(`✗ ${failed.length} of ${plugins.length} bundled chat plugins cannot load: ${failed.join(", ")}`);
  process.exit(1);
}
console.log(`✓ all ${plugins.length} bundled chat plugins load`);
// Some plugins keep timers alive once loaded.
process.exit(0);

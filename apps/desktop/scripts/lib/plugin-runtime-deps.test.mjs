import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isChannelPlugin, mergePluginDependencies, readBundledPlugins } from "./plugin-runtime-deps.mjs";

let extensionsDir;

const plugin = (id, manifest) => {
  fs.mkdirSync(path.join(extensionsDir, id), { recursive: true });
  if (manifest) {
    fs.writeFileSync(path.join(extensionsDir, id, "package.json"), JSON.stringify(manifest));
  }
};

beforeEach(() => {
  extensionsDir = fs.mkdtempSync(path.join(os.tmpdir(), "plugin-deps-"));
});
afterEach(() => fs.rmSync(extensionsDir, { recursive: true, force: true }));

describe("bundled plugin dependencies", () => {
  it("adds the packages only a plugin's own manifest names", () => {
    plugin("whatsapp", { openclaw: { channel: { id: "whatsapp" } }, dependencies: { baileys: "7.0.0" } });
    plugin("line", { openclaw: { channel: { id: "line" } }, dependencies: { "@line/bot-sdk": "11.5.0", zod: "4.6.7" } });
    plugin("no-manifest");

    const plugins = readBundledPlugins(extensionsDir);
    const { manifest, added } = mergePluginDependencies({ name: "openclaw", dependencies: { zod: "4.6.7" } }, plugins);

    expect(plugins.map(({ id }) => id)).toEqual(["line", "whatsapp"]);
    expect(manifest.dependencies).toEqual({ zod: "4.6.7", baileys: "7.0.0", "@line/bot-sdk": "11.5.0" });
    expect(added).toEqual(["@line/bot-sdk", "baileys"]);
  });

  it("keeps optional packages optional, so a platform without them still installs", () => {
    plugin("matrix", { optionalDependencies: { native: "1.0.0" } });

    const { manifest } = mergePluginDependencies({ dependencies: {} }, readBundledPlugins(extensionsDir));

    expect(manifest.dependencies).toEqual({});
    expect(manifest.optionalDependencies).toEqual({ native: "1.0.0" });
  });

  it("refuses two versions of one package and names who wants which", () => {
    plugin("a", { dependencies: { sdk: "1.0.0" } });
    plugin("b", { dependencies: { sdk: "2.0.0" } });

    expect(() => mergePluginDependencies({ dependencies: {} }, readBundledPlugins(extensionsDir))).toThrow(
      /sdk: a needs 1\.0\.0, b needs 2\.0\.0/,
    );
  });

  it("does not modify the manifest it was given", () => {
    plugin("a", { dependencies: { sdk: "1.0.0" } });
    const root = { dependencies: { zod: "4.6.7" } };
    mergePluginDependencies(root, readBundledPlugins(extensionsDir));
    expect(root).toEqual({ dependencies: { zod: "4.6.7" } });
  });

  it("tells chat apps from other plugins", () => {
    expect(isChannelPlugin({ manifest: { openclaw: { channel: { id: "x" } } } })).toBe(true);
    expect(isChannelPlugin({ manifest: { openclaw: {} } })).toBe(false);
  });
});

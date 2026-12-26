// Which npm packages the bundled plugins need at runtime, read from the plugins
// themselves. Upstream declares a plugin's packages only in that plugin's own
// manifest and lets npm install them per plugin. We ship all plugins in one
// folder with one package.json, so those packages have to be added to it.

import fs from "node:fs";
import path from "node:path";

const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

/** Built plugins under dist/extensions, sorted by id. Folders without a manifest are skipped. */
export function readBundledPlugins(extensionsDir) {
  return fs
    .readdirSync(extensionsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => ({ id: entry.name, dir: path.join(extensionsDir, entry.name) }))
    .filter(({ dir }) => fs.existsSync(path.join(dir, "package.json")))
    .map((plugin) => ({ ...plugin, manifest: readJson(path.join(plugin.dir, "package.json")) }))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
}

export const isChannelPlugin = ({ manifest }) => Boolean(manifest.openclaw?.channel);

/**
 * Add each plugin's runtime dependencies to the payload manifest.
 * One flat node_modules can hold one version of a package, so two different
 * pins are an error here rather than a plugin that breaks on users' computers.
 */
export function mergePluginDependencies(rootManifest, plugins) {
  const dependencies = { ...rootManifest.dependencies };
  const optionalDependencies = { ...rootManifest.optionalDependencies };
  const owners = new Map(
    Object.keys({ ...optionalDependencies, ...dependencies }).map((name) => [name, "openclaw"]),
  );
  const added = [];
  const problems = [];

  const merge = (id, target, wanted) => {
    for (const [name, spec] of Object.entries(wanted ?? {})) {
      const present = dependencies[name] ?? optionalDependencies[name];
      if (present === undefined) {
        target[name] = spec;
        owners.set(name, id);
        added.push(name);
      } else if (present !== spec) {
        problems.push(`${name}: ${owners.get(name)} needs ${present}, ${id} needs ${spec}`);
      }
    }
  };
  for (const { id, manifest } of plugins) {
    merge(id, dependencies, manifest.dependencies);
    merge(id, optionalDependencies, manifest.optionalDependencies);
  }
  if (problems.length > 0) {
    throw new Error(`plugins disagree about package versions:\n  ${problems.join("\n  ")}`);
  }
  return {
    manifest: {
      ...rootManifest,
      dependencies,
      ...(Object.keys(optionalDependencies).length > 0 ? { optionalDependencies } : {}),
    },
    added,
  };
}

// Builds companions-<version>.flockplugin: a zip with plugin.json, the modules
// that the backend runs, and SHA256SUMS over them.
//
//   node build/pack.mjs <folder outside the plugin> [--version 0.5.3]
//
// Historical manifest transformations are only for in-memory test fixtures.
//
// Only modules get in. Tests and the local logs that Git ignores are left out,
// and any other file, such as data, a log or a key, stops the build: nobody meant
// to put it there. The finished package is read back and checked before it is
// written.

import { spawnSync } from "node:child_process";
import { isBuiltin } from "node:module";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, join, posix, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { readZip, writeZip } from "./zip.mjs";

const PLUGIN = fileURLToPath(new URL("..", import.meta.url));
const MANIFEST = "plugin.json";
const SUMS = "SHA256SUMS";
const FOLDERS = ["backend", "src"];

/** Git ignores this log, and every module keeps one beside it. */
const isLeftOut = (name) =>
  name.endsWith(".test.mjs") || name === "verification.log";

/** All that a package may hold. A name has no second meaning on Windows. */
const ALLOWED =
  /^(?:plugin\.json|SHA256SUMS|(?:backend|src)\/(?:[a-z][a-z0-9-]*\/)*[a-z][a-z0-9-]*\.mjs)$/;
const PRIVATE_FOLDER = /(?:^|\/)(?:data|logs?|histories)\//;

/** This plugin is about text alone and stands without any other plugin. */
// Keep the literal terms out of the builder and its test fixtures too.
const FOREIGN =
  /[v]oice|[s]peech|[a]udio|[m]icrophone|(?<![a-z])(?:[t]ts|[s]tt)(?![a-z])/i;

const BRANDS =
  /\b(?:[g]rok|[x]ai|[a]ni|[r]udi|[r]udy|[v]alentine|[m]ika|[a]ra|[r]eplika|[c]haracter\.ai|[c]laude|[c]odex|[a]ntigravity|[k]imi|[z]ai|[o]penai|[a]nthropic|[c]hatgpt|[g]emini)\b/i;

/** A place on somebody's machine. */
const HOME = /[a-z]:[\\/]+users[\\/]|\/(?:home|Users)\/\w/i;

const VERSION = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;

/** What plugin.json says since 0.2.0, and an older version does not have. */
const SINCE_0_2 = {
  // A host of API 1.0 refuses a manifest with these members or permissions.
  members: ["name", "description"],
  permissions: ["chat.history:read", "chat.send", "notify"],
  contributions: ["sidebar.view"],
  commands: ["history-import"],
  fields: ["deliver"],
};

const sha256 = (content) => createHash("sha256").update(content).digest("hex");

/**
 * The files of the package, by name and in order.
 * @param {string} [plugin] The plugin's folder.
 * @returns {[name: string, content: Buffer][]}
 */
export function collect(plugin = PLUGIN) {
  const files = [[MANIFEST, readFileSync(join(plugin, MANIFEST))]];
  const walk = (folder) => {
    for (const entry of readdirSync(join(plugin, folder), {
      withFileTypes: true,
    })) {
      const name = `${folder}/${entry.name}`;
      if (entry.isDirectory()) walk(name);
      else if (!entry.isFile()) throw new Error(`${name} is not a plain file.`);
      else if (!isLeftOut(entry.name)) {
        files.push([name, readFileSync(join(plugin, name))]);
      }
    }
  };
  for (const folder of FOLDERS) walk(folder);
  return files.sort(([a], [b]) => (a < b ? -1 : 1));
}

export function checkNeutrality(name, text) {
  if (BRANDS.test(name) || BRANDS.test(text)) {
    throw new Error(name + " names a brand or character.");
  }
  if (FOREIGN.test(text)) {
    throw new Error(name + " names something of another plugin.");
  }
}

function checkFile(name, content) {
  if (!ALLOWED.test(name) || PRIVATE_FOLDER.test(name)) {
    throw new Error(`${name} does not belong in the package.`);
  }
  const text = content.toString("utf8");
  if (text.includes("\0") || text.includes("\uFFFD")) {
    throw new Error(`${name} is not UTF-8 text.`);
  }
  if (HOME.test(text)) throw new Error(`${name} names a private folder.`);
  checkNeutrality(name, text);
}

// Parse as data in a single build-only process. No linking or evaluation.
function checkImports(files) {
  const modules = files.filter(([name]) => name.endsWith(".mjs"));
  const names = new Set(modules.map(([name]) => name));
  const parser = [
    'const { SourceTextModule } = require("node:vm");',
    'const sources = JSON.parse(require("node:fs").readFileSync(0, "utf8"));',
    'if (process.versions.node.split(".")[0] !== "24") throw Error("Node 24 required");',
    'process.stdout.write(JSON.stringify(sources.map(source => new SourceTextModule(source).moduleRequests)));',
  ].join("\n");
  const result = spawnSync(process.execPath, ["--experimental-vm-modules", "-e", parser], {
    input: JSON.stringify(modules.map(([, content]) => content.toString("utf8"))),
    encoding: "utf8",
  });
  if (result.status !== 0) throw new Error("Module parsing failed. Use Node 24.");
  const requests = JSON.parse(result.stdout);
  for (const [index, [name]] of modules.entries()) {
    for (const { specifier, attributes } of requests[index]) {
      if (Object.keys(attributes).length) throw new Error("Unsupported module attributes.");
      if (isBuiltin(specifier)) continue;
      const path = posix.join(posix.dirname(name), specifier);
      if (!/^\.{1,2}\//.test(specifier) || !names.has(path))
        throw new Error(name + " imports " + specifier + ", which is not packed.");
    }
  }
}

/**
 * Checks a finished package and returns its manifest.
 * @param {Buffer} zip
 */
export function verify(zip) {
  const files = readZip(zip);
  const contents = new Map(files);
  if (contents.size !== files.length) throw new Error("A file is there twice.");
  for (const needed of [MANIFEST, SUMS]) {
    if (!contents.has(needed)) throw new Error(`${needed} is missing.`);
  }
  const listed = new Map(
    contents
      .get(SUMS)
      .toString("utf8")
      .trimEnd()
      .split("\n")
      .map((line) => [line.slice(66), line.slice(0, 64)]),
  );
  for (const [name, content] of files) {
    checkFile(name, content);
    if (name === SUMS) continue;
    if (listed.get(name) !== sha256(content)) {
      throw new Error(`${name} is not the file that ${SUMS} lists.`);
    }
    listed.delete(name);
  }
  for (const name of listed.keys()) {
    throw new Error(`${name} is listed and missing.`);
  }
  if (!contents.get(SUMS).equals(checksums(files.filter(([name]) => name !== SUMS))))
    throw new Error("The SHA256SUMS rows are not unique and canonical.");
  checkImports(files);
  const manifest = JSON.parse(contents.get(MANIFEST).toString("utf8"));
  if (!contents.has(manifest.backend.entry)) {
    throw new Error(`${manifest.backend.entry} is missing.`);
  }
  return manifest;
}

function checksums(files) {
  const sums = files
    .map(([name, content]) => `${sha256(content)}  ${name}\n`)
    .join("");
  return Buffer.from(sums);
}

/**
 * Puts SHA256SUMS before the files and checks the result.
 * @param {[name: string, content: Buffer][]} files
 */
export function build(files) {
  const zip = writeZip([[SUMS, checksums(files)], ...files]);
  return { zip, manifest: verify(zip) };
}

function asBefore(manifest, version) {
  const { members, permissions, contributions, commands, fields } = SINCE_0_2;
  const contributes = Object.fromEntries(
    Object.entries(manifest.contributes).filter(
      ([type]) => !contributions.includes(type),
    ),
  );
  const older = {
    ...manifest,
    version,
    permissions: manifest.permissions.filter(
      (name) => !permissions.includes(name),
    ),
    contributes: {
      ...contributes,
      command: contributes.command
        .filter(({ id }) => !commands.includes(id))
        .map((command) =>
          command.fields
            ? {
                ...command,
                fields: command.fields.filter(
                  ({ key }) => !fields.includes(key),
                ),
              }
            : command,
        ),
    },
  };
  return Object.fromEntries(
    Object.entries(older).filter(([name]) => !members.includes(name)),
  );
}

/** The same files, with another version in the manifest. */
export function fixtureFiles(version) {
  const snapshot = new Map([
    ["0.1.0", "0.2.0"], ["0.2.0", "0.2.0"],
    ["0.3.0", "0.3.1"], ["0.3.1", "0.3.1"], ["0.4.0", "0.4.0"],
  ]).get(version);
  if (!snapshot) throw new Error("Unknown fixture version.");
  return collect().map(([name, content]) => {
    if (name !== MANIFEST) return [name, content];
    const source = readFileSync(new URL("./plugin-" + snapshot + ".json", import.meta.url));
    const current = JSON.parse(source.toString("utf8"));
    const manifest = version.startsWith("0.1.")
      ? asBefore(current, version)
      : { ...current, version };
    return [name, Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`)];
  });
}

/**
 * Writes the package and returns its path and SHA-256.
 * @param {string} folder
 * @param {{ version?: string }} [options]
 */
export function pack(folder, { version } = {}) {
  const target = resolve(folder);
  const inside = relative(PLUGIN, target);
  if (!inside.startsWith("..") && !isAbsolute(inside)) {
    throw new Error("The package goes to a folder outside the plugin.");
  }
  if (version !== undefined && !VERSION.test(version))
    throw new Error("A version looks like 0.5.3.");
  const { zip, manifest } = build(collect());
  if (version !== undefined && version !== manifest.version)
    throw new Error("Only the current version can be packed.");
  const path = join(target, `${manifest.id}-${manifest.version}.flockplugin`);
  mkdirSync(target, { recursive: true });
  try {
    writeFileSync(path, zip, { flag: "wx", flush: true });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  const actual = readFileSync(path);
  if (!actual.equals(zip) || sha256(actual) !== sha256(zip))
    throw new Error("Archive differs from the candidate. Keep the existing file.");
  return { path, sha256: sha256(zip) };
}

if (import.meta.main) {
  const { values, positionals, tokens } = parseArgs({
    options: { version: { type: "string" } },
    allowPositionals: true,
    strict: false,
    tokens: true,
  });
  const { version } = values;
  const isKnown = tokens.every(
    ({ kind, name }) => kind !== "option" || name === "version",
  );
  if (!isKnown || positionals.length !== 1 || version === true) {
    console.error(
      "Usage: node build/pack.mjs <folder outside the plugin> [--version 0.5.3]",
    );
    process.exitCode = 2;
  } else {
    const packed = pack(positionals[0], { version });
    console.log(`${packed.sha256}  ${packed.path}`);
  }
}

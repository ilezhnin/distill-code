// The host's rules for plugin.json (`plugin_host/manifest.rs`), so that a
// package the host would refuse is never built. Not checked: JSON with a member
// given twice, which `JSON.parse` does not show.

const MAX_BYTES = 64 * 1024;
const SLUG = /^[a-z0-9-]{1,32}$/;
const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-(0|[1-9]\d*|\d*[a-zA-Z-][\da-zA-Z-]*)(\.(0|[1-9]\d*|\d*[a-zA-Z-][\da-zA-Z-]*))*)?(\+[\da-zA-Z-]+(\.[\da-zA-Z-]+)*)?$/;
const WINDOWS_DEVICE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i;
/** The permissions of host API 1.0, and those of 1.1 that Voice asks for. */
const PERMISSIONS = new Set([
  "ui",
  "chat.events:text",
  "chat.message:read",
  "chat.input",
  "device.audio",
  "network",
  "process.spawn",
  "background",
]);
const ENTRY = { exe: /\.exe$/, node: /\.(js|cjs|mjs)$/ };

const isText = (value) => typeof value === "string";
const isSize = (value) =>
  Number.isSafeInteger(value) && value >= 0 && value < 2 ** 32;
/** What is shown on one line. */
const isLine = (value, max) =>
  isText(value) &&
  value !== "" &&
  value === value.trim() &&
  value.length <= max &&
  !/\p{Cc}/u.test(value);
const isTexts = (value) => Array.isArray(value) && value.every(isText);
const isObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const isPlain = (part) =>
  /^[a-zA-Z0-9._-]+$/.test(part) &&
  !part.endsWith(".") &&
  !WINDOWS_DEVICE.test(part);

/** Each member: whether it has to be there, and what it may be. */
const MEMBERS = {
  id: [true, (id) => isText(id) && SLUG.test(id) && !WINDOWS_DEVICE.test(id)],
  version: [true, (version) => isText(version) && SEMVER.test(version)],
  name: [false, (name) => isLine(name, 64)],
  description: [false, (description) => isLine(description, 200)],
  installTerms: [false, (terms) => isObject(terms) && Object.keys(terms).length === 3 &&
    isLine(terms.en, 320) && isLine(terms.es, 320) && isTexts(terms.files) &&
    terms.files.length >= 1 && terms.files.length <= 4 && new Set(terms.files).size === terms.files.length &&
    terms.files.every((path) => path.split("/").every(isPlain))],
  hostApi: [true, (range) => isText(range) && /^\^1\.[0345]$/.test(range)],
  minApp: [true, (version) => isText(version) && SEMVER.test(version)],
  dataSchema: [true, isSize],
  backend: [true, isObject],
  permissions: [false, isTexts],
  contributes: [false, isObject],
  obligationKinds: [false, isTexts],
  activation: [false, isTexts],
  locales: [false, isTexts],
  stateCapMb: [false, (value) => value === null || isSize(value)],
  migrateTimeoutSec: [false, (value) => value === null || isSize(value)],
};

export class ManifestError extends Error {
  name = "ManifestError";
}

function check(valid, message) {
  if (!valid) throw new ManifestError(`plugin.json: ${message}`);
}

function checkBackend({ kind, entry, ...rest }) {
  check(Object.keys(rest).length === 0, "backend has an unknown member");
  check(Object.hasOwn(ENTRY, kind), "backend.kind must be exe or node");
  check(isText(entry), "backend.entry must be a text");
  const [folder, ...parts] = entry.split("/");
  check(
    folder === "backend" && parts.length > 0 && parts.every(isPlain),
    "backend.entry must be a plain path below backend/",
  );
  check(ENTRY[kind].test(entry), `backend.entry is not a file for ${kind}`);
}

const FIELD_TYPES = ["boolean", "number", "string", "select"];

/** Whether a field can ever have this value. */
function canBe({ type, options = [], min, max }, value) {
  if (type === "select")
    return options.some((option) => option.value === value);
  if (type === "boolean") return typeof value === "boolean";
  if (type === "string") return isText(value);
  return Number.isFinite(value) && !(value < min) && !(value > max);
}

/** `{ key, is }`: the field `key` has the value `is`, or one of the list. */
function checkRule(rule, fields, name) {
  check(
    isObject(rule) && Object.keys(rule).sort().join() === "is,key",
    `${name} must be { key, is }`,
  );
  const field = fields.find(({ key }) => key === rule.key);
  check(field, `${name} names a field that is not above it`);
  const values = Array.isArray(rule.is) ? rule.is : [rule.is];
  check(
    values.length >= 1 && values.length <= 16,
    `${name} must have 1 to 16 values`,
  );
  check(
    values.every((value) => canBe(field, value)),
    `${name} waits for a value that ${rule.key} never has`,
  );
}

/** A button on a message. With `activeLabel` it also ends what it started. */
function checkAction({ id, activeLabel, activeIcon, requiresChatOn = false }) {
  check(
    activeLabel === undefined || isLine(activeLabel, 60),
    `activeLabel of ${id} must be a line`,
  );
  check(
    activeIcon === undefined ||
      (activeIcon === "stop" && activeLabel !== undefined),
    `activeIcon of ${id} must be stop, next to an activeLabel`,
  );
  check(
    typeof requiresChatOn === "boolean",
    `requiresChatOn of ${id} must be a boolean`,
  );
}

/** The groups of a settings form, and what each field waits for. */
function checkSettings({ id, fields = [] }) {
  check(
    Array.isArray(fields) && fields.every(isObject),
    `fields of ${id} must be a list of objects`,
  );
  for (const [index, { key, group, visibleWhen }] of fields.entries()) {
    check(
      group === undefined || isLine(group, 40),
      `group of ${key} must be a line`,
    );
    if (visibleWhen === undefined) continue;
    checkRule(visibleWhen, fields.slice(0, index), `visibleWhen of ${key}`);
  }
}

/** Host API 1.5 offers two alternative editors for command text. */
function checkInput({ key, type, multiline, fileExtensions }, kind, hostApi) {
  if (multiline === undefined && fileExtensions === undefined) return;
  check(
    hostApi === "^1.5" && kind === "command" && type === "string",
    `multiline and fileExtensions on ${key} need an API 1.5 command string`,
  );
  if (multiline !== undefined) {
    check(typeof multiline === "boolean", `multiline of ${key} must be boolean`);
    check(fileExtensions === undefined, `${key} cannot combine both editors`);
    return;
  }
  check(
    isTexts(fileExtensions) &&
      fileExtensions.length >= 1 &&
      fileExtensions.length <= 16 &&
      new Set(fileExtensions).size === fileExtensions.length &&
      fileExtensions.every((ext) => /^[a-z0-9]{1,16}$/.test(ext)),
    `fileExtensions of ${key} needs 1 to 16 distinct lowercase extensions`,
  );
}

/** What the form of a command is built from. */
function checkCommand({
  id,
  label,
  group,
  advanced = false,
  fields = [],
  requiresChatOn = true,
}) {
  check(isLine(label, 80), `command ${id} has no label`);
  check(
    group === undefined || isLine(group, 40),
    `group of ${id} must be a line`,
  );
  check(typeof advanced === "boolean", `advanced of ${id} must be a boolean`);
  check(
    Array.isArray(fields) && fields.every(isObject),
    `fields of ${id} must be a list of objects`,
  );
  check(fields.length <= 12, `command ${id} has more than 12 fields`);
  const keys = new Set();
  for (const { key, label, type, required = false, options } of fields) {
    const name = `field ${key} of ${id}`;
    check(isText(key) && key !== "" && !keys.has(key), `${name} has a bad key`);
    keys.add(key);
    check(isLine(label, 80), `${name} has no label`);
    check(FIELD_TYPES.includes(type), `${name} has an unknown type`);
    check(typeof required === "boolean", `${name} has a bad required`);
    check(
      type !== "select" || (Array.isArray(options) && options.length > 0),
      `${name} has no options`,
    );
  }
  if (requiresChatOn === true) return;
  checkRule(requiresChatOn, fields, `requiresChatOn of ${id}`);
}

/** Resolve references after all local commands have been checked. */
function checkSections({ hostApi, contributes }) {
  const sections = contributes?.["sidebar.itemSection"];
  if (!sections) return;
  check(hostApi === "^1.5", "sidebar.itemSection needs API 1.5");
  check(sections.length <= 6, "more than 6 sidebar.itemSection entries");
  const local = new Map(contributes.command?.map((cmd) => [cmd.id, cmd]));
  for (const { id, title, commands, detailCommand } of sections) {
    check(isLine(title, 60), `section ${id} needs a one-line title`);
    check(
      isTexts(commands) && commands.length >= 1 && commands.length <= 12,
      `section ${id} needs 1 to 12 commands`,
    );
    const refs = detailCommand === undefined ? commands : [...commands, detailCommand];
    for (const ref of refs) {
      const command = local.get(ref);
      check(command, `section ${id} must name a local command`);
      check(isLine(command.label, 60), `command ${ref} needs a short label`);
      for (const { key } of command.fields ?? [])
        check(/^[a-zA-Z0-9_-]{1,40}$/.test(key), `bad key in command ${ref}`);
    }
  }
}

/** Reads the bytes of a manifest, or throws a `ManifestError` with the reason. */
export function readManifest(bytes) {
  check(bytes.length <= MAX_BYTES, `more than ${MAX_BYTES} bytes`);
  let manifest;
  try {
    manifest = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    );
  } catch {
    check(false, "not JSON");
  }
  check(isObject(manifest), "not an object");
  for (const name of Object.keys(manifest)) {
    check(Object.hasOwn(MEMBERS, name), `unknown member ${name}`);
  }
  for (const [name, [required, fits]] of Object.entries(MEMBERS)) {
    if (!Object.hasOwn(manifest, name)) check(!required, `${name} is missing`);
    else check(fits(manifest[name]), `${name} has a value that is not allowed`);
  }
  checkBackend(manifest.backend);
  for (const name of manifest.permissions ?? []) {
    check(
      PERMISSIONS.has(name),
      `Voice may not ask for the permission ${name}`,
    );
  }
  const ids = new Set();
  for (const [kind, entries] of Object.entries(manifest.contributes ?? {})) {
    check(Array.isArray(entries), `contributes.${kind} must be a list`);
    for (const entry of entries) {
      check(isObject(entry), `contributes.${kind} must hold objects`);
      const { id, optional = false } = entry;
      check(isText(id) && SLUG.test(id), `contributes.${kind} has a bad id`);
      check(!ids.has(id), `two contributions have the id ${id}`);
      check(
        typeof optional === "boolean",
        `optional of ${id} must be a boolean`,
      );
      ids.add(id);
      if (kind === "command") checkCommand(entry);
      if (kind === "message.action") checkAction(entry);
      if (kind === "settings.schema") checkSettings(entry);
      if (kind === "command" || kind === "settings.schema")
        for (const field of entry.fields ?? [])
          checkInput(field, kind, manifest.hostApi);
    }
  }
  checkSections(manifest);
  return manifest;
}

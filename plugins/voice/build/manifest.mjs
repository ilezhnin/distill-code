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
/** The ranges whose lowest version knows the editors and forms of API 1.5. */
const ITEM_FORMS = ["^1.5", "^1.7"];
/** The one that knows collections, options a command answers and sliders. */
const WORKBENCH = "^1.7";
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
  hostApi: [true, (range) => isText(range) && /^\^1\.[03457]$/.test(range)],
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

/** One member of an object, as in `MEMBERS`. */
const needed = (fits) => [true, fits];
const maybe = (fits) => [false, fits];
const isFlag = (value) => typeof value === "boolean";
const isId = (value) => isText(value) && SLUG.test(value);
const isKey = (value) => isText(value) && /^[a-zA-Z0-9_-]{1,40}$/.test(value);
const isLineOf = (max) => (value) => isLine(value, max);
const isOneOf = (...values) => (value) => values.includes(value);
const isFixedArgs = (value) =>
  isObject(value) &&
  Object.keys(value).length <= 4 &&
  Object.entries(value).every(
    ([key, arg]) =>
      isKey(key) &&
      (isFlag(arg) ||
        Number.isFinite(arg) ||
        (isText(arg) && arg.length <= 120 && !/\p{Cc}/u.test(arg))),
  );

/** Holds an object to its members: none is unknown, missing or misspelt. */
function checkShape(value, shape, name) {
  check(isObject(value), `${name} is not an object`);
  for (const member of Object.keys(value))
    check(Object.hasOwn(shape, member), `${name} has an unknown ${member}`);
  for (const [member, [required, fits]] of Object.entries(shape)) {
    if (!Object.hasOwn(value, member)) check(!required, `${name} has no ${member}`);
    else check(fits(value[member]), `${member} of ${name} is not allowed`);
  }
}

const CONFIRM = {
  title: needed(isLineOf(80)),
  description: needed(isLineOf(240)),
  confirmLabel: maybe(isLineOf(40)),
};
const ACTION = {
  id: needed(isId),
  label: needed(isLineOf(40)),
  command: needed(isId),
  argKey: maybe(isKey),
  fixedArgs: maybe(isFixedArgs),
  placement: maybe(isOneOf("inline", "menu")),
  mode: maybe(isOneOf("dialog", "instant")),
  destructive: maybe(isFlag),
  confirm: maybe(isObject),
  requiresChat: maybe(isFlag),
  whenFlag: maybe((flag) => isText(flag) && isKey(flag.replace(/^!/, ""))),
  seedTitleArg: maybe(isKey),
};
const CHILDREN = {
  label: needed(isLineOf(40)),
  singularLabel: needed(isLineOf(40)),
  emptyText: maybe(isLineOf(160)),
  listCommand: needed(isId),
  parentArg: needed(isKey),
  cursorArg: maybe(isKey),
  createCommand: maybe(isId),
  createLabel: maybe(isLineOf(40)),
  deleteCommand: maybe(isId),
  deleteArg: maybe(isKey),
  deleteConfirm: maybe(isObject),
  previewCommand: maybe(isId),
  previewArg: maybe(isKey),
};
const COLLECTION = {
  id: needed(isId),
  optional: maybe(isFlag),
  label: needed(isLineOf(40)),
  singularLabel: needed(isLineOf(40)),
  description: maybe(isLineOf(200)),
  emptyTitle: maybe(isLineOf(60)),
  emptyDescription: maybe(isLineOf(200)),
  itemArg: needed(isKey),
  listCommand: needed(isId),
  createCommand: maybe(isId),
  createLabel: maybe(isLineOf(40)),
  createPromptChild: maybe(isFlag),
  deleteCommand: maybe(isId),
  deleteConfirm: maybe(isObject),
  actions: maybe((list) => Array.isArray(list) && list.length <= 6),
  children: maybe(isObject),
};
const BINDING = {
  label: needed(isLineOf(60)),
  description: maybe(isLineOf(200)),
  optionsCommand: needed(isId),
  valueKey: needed(isKey),
  saveCommand: needed(isId),
  saveArgKey: needed(isKey),
  fixedArgs: maybe(isFixedArgs),
  allowEmpty: maybe(isFlag),
  emptyLabel: maybe(isLineOf(60)),
  requiresChatOn: maybe(isFlag),
};
const QUICK_ACTION = {
  command: needed(isId),
  label: needed(isLineOf(40)),
  variant: maybe(isOneOf("outline", "ghost")),
  requiresSelection: maybe(isFlag),
  bindArgKey: maybe(isKey),
  selectCreated: maybe(isFlag),
  createdIdKey: maybe(isKey),
};
const MANAGE_LINK = {
  label: needed(isLineOf(60)),
  collectionId: maybe(isId),
};
/** What a field has beside an `optionsCommand`, and what a setting adds. */
const OPTIONS = {
  allowEmpty: isFlag,
  emptyLabel: isLineOf(60),
  emptyStateText: isLineOf(120),
};
const SAVED = {
  saveCommand: isId,
  saveArgKey: isKey,
  saveFixedArgs: isFixedArgs,
  manageCollectionId: isId,
};
const NUMBER = {
  control: isOneOf("slider", "input"),
  displayFormat: isOneOf("number", "percent", "multiplier", "signed"),
  unit: isLineOf(16),
};
/** How the choice of a setting is listened to. */
const PREVIEW = { previewCommand: isId, previewArg: isKey };
const FIELD_MEMBERS = ["optionsCommand", ...[OPTIONS, SAVED, NUMBER, PREVIEW].flatMap(Object.keys)];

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
function canBe({ type, options = [], min, max, optionsCommand, allowEmpty }, value) {
  // Only the command knows which options there are.
  if (type === "select" && optionsCommand !== undefined)
    return isText(value) && (value !== "" || allowEmpty === true);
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
    const earlier = fields.slice(0, index);
    checkRule(visibleWhen, earlier, `visibleWhen of ${key}`);
    const named = earlier.find((field) => field.key === visibleWhen.key);
    check(
      named.optionsCommand === undefined,
      `visibleWhen of ${key} names a field whose options a command answers`,
    );
  }
}

/** The members API 1.7 gave the fields of settings and of commands. */
function checkField(field, kind, hostApi) {
  const { key, type, options, setupCommand, optionsCommand } = field;
  const has = (member) => field[member] !== undefined;
  const isPlayed = has("previewCommand") && has("previewArg");
  check(
    (options ?? []).every(({ playable }) => playable === undefined || (isPlayed && isFlag(playable))),
    `playable of an option of ${key} is a flag next to a previewCommand`,
  );
  const given = FIELD_MEMBERS.filter(has);
  if (given.length === 0) return;
  check(hostApi === WORKBENCH, `${given[0]} on ${key} needs API 1.7`);
  for (const [member, fits] of Object.entries({ ...OPTIONS, ...SAVED, ...NUMBER, ...PREVIEW }))
    check(!has(member) || fits(field[member]), `${member} of ${key} is not allowed`);
  check(
    type === "number" || !Object.keys(NUMBER).some(has),
    `${key} is no number and cannot be shown as one`,
  );
  // The host passes these on as they are, and Flock leaves out a button it
  // cannot make out. Without this check nobody would be told.
  check(
    isPlayed || !Object.keys(PREVIEW).some(has),
    `${key} needs a previewCommand with a previewArg`,
  );
  check(
    !isPlayed || (kind === "settings.schema" && type === "select"),
    `${key} is no select of the settings, which alone are listened to`,
  );
  if (field.control === "slider") {
    const { min, max, step } = field;
    check(
      Number.isFinite(min) && Number.isFinite(max) && min < max &&
        (step === undefined || (step > 0 && step <= max - min)),
      `the slider ${key} needs a min below its max and a step between them`,
    );
  }
  if (optionsCommand === undefined) {
    const stray = Object.keys({ ...OPTIONS, ...SAVED }).find(has);
    check(stray === undefined, `${stray} of ${key} needs an optionsCommand`);
    return;
  }
  check(
    isId(optionsCommand) && type === "select" && options === undefined && setupCommand === undefined,
    `${key} needs to be a select with an optionsCommand alone`,
  );
  check(
    !has("emptyLabel") || field.allowEmpty === true || (kind === "command" && field.required !== true),
    `emptyLabel of ${key} needs a field that can be left empty`,
  );
  check(
    kind === "settings.schema" || !Object.keys(SAVED).some(has),
    `${key} is no setting, so no command saves it`,
  );
  if (has("saveCommand")) {
    check(has("saveArgKey"), `${key} needs a saveArgKey`);
    check(!has("default"), `${key} is saved by a command and has no default`);
  } else
    check(!has("saveArgKey") && !has("saveFixedArgs"), `${key} needs a saveCommand`);
}

/** Host API 1.5 offers two alternative editors for command text. */
function checkInput({ key, type, multiline, fileExtensions }, kind, hostApi) {
  if (multiline === undefined && fileExtensions === undefined) return;
  check(
    ITEM_FORMS.includes(hostApi) && kind === "command" && type === "string",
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
  hidden,
  inlineResult,
}, hostApi) {
  for (const flag of [hidden, inlineResult])
    check(
      flag === undefined || (hostApi === WORKBENCH && isFlag(flag)),
      `hidden and inlineResult of ${id} are flags of API 1.7`,
    );
  check(
    inlineResult !== true || fields.length === 0,
    `inlineResult of ${id} needs a command without fields`,
  );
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
  for (const { key, label, type, required = false, options, optionsCommand } of fields) {
    const name = `field ${key} of ${id}`;
    check(isText(key) && key !== "" && !keys.has(key), `${name} has a bad key`);
    keys.add(key);
    check(isLine(label, 80), `${name} has no label`);
    check(FIELD_TYPES.includes(type), `${name} has an unknown type`);
    check(typeof required === "boolean", `${name} has a bad required`);
    check(
      type !== "select" || optionsCommand !== undefined ||
        (Array.isArray(options) && options.length > 0),
      `${name} has no options`,
    );
  }
  if (requiresChatOn === true) return;
  checkRule(requiresChatOn, fields, `requiresChatOn of ${id}`);
}

/** What the references of a manifest lead to: its own commands and lists. */
function readLocal({ command = [], collection = [] } = {}) {
  const commands = new Map(command.map((entry) => [entry.id, entry]));
  const collections = new Set(collection.map(({ id }) => id));
  return {
    command(ref, from) {
      const found = commands.get(ref);
      check(found, `${from} must name a local command`);
      check(isLine(found.label, 60), `command ${ref} needs a short label`);
      for (const { key } of found.fields ?? [])
        check(isKey(key), `bad key in command ${ref}`);
      return found;
    },
    collection(ref, from) {
      check(collections.has(ref), `${from} must name a local collection`);
    },
  };
}

/** Resolve references after all local commands have been checked. */
function checkSections({ hostApi, contributes }, local) {
  const sections = contributes?.["sidebar.itemSection"];
  if (!sections) return;
  check(ITEM_FORMS.includes(hostApi), "sidebar.itemSection needs API 1.5");
  check(sections.length <= 6, "more than 6 sidebar.itemSection entries");
  for (const section of sections) {
    const { id, title, commands, detailCommand } = section;
    const { binding, quickActions, manageLink } = section;
    const name = `section ${id}`;
    check(isLine(title, 60), `${name} needs a one-line title`);
    check(
      hostApi === WORKBENCH || [binding, quickActions, manageLink].every((part) => part === undefined),
      `${name} has parts that need API 1.7`,
    );
    check(
      (commands === undefined && binding !== undefined) ||
        (isTexts(commands) && commands.length >= 1 && commands.length <= 12),
      `${name} needs 1 to 12 commands`,
    );
    for (const ref of commands ?? []) local.command(ref, name);
    if (detailCommand !== undefined) local.command(detailCommand, name);
    if (binding !== undefined) {
      checkShape(binding, BINDING, `binding of ${name}`);
      for (const member of ["optionsCommand", "saveCommand"])
        local.command(binding[member], `${member} of ${name}`);
      checkTakes(local.command(binding.saveCommand, name), binding.saveArgKey);
    }
    if (quickActions !== undefined) {
      check(
        Array.isArray(quickActions) && quickActions.length <= 4,
        `${name} has more than 4 quickActions`,
      );
      for (const action of quickActions) {
        checkShape(action, QUICK_ACTION, `a quick action of ${name}`);
        const command = local.command(action.command, name);
        if (action.bindArgKey !== undefined) checkTakes(command, action.bindArgKey);
      }
    }
    if (manageLink !== undefined) {
      checkShape(manageLink, MANAGE_LINK, `manageLink of ${name}`);
      if (manageLink.collectionId !== undefined)
        local.collection(manageLink.collectionId, `manageLink of ${name}`);
    }
  }
}

function checkTakes({ id, fields = [] }, arg) {
  check(fields.some(({ key }) => key === arg), `command ${id} takes no ${arg}`);
}

/** The commands and lists that the fields of a form name. */
function checkFieldReferences({ id, fields = [] }, local) {
  for (const field of fields) {
    const { key, optionsCommand, saveCommand, saveArgKey, manageCollectionId } = field;
    const { previewCommand, previewArg } = field;
    const name = `field ${key} of ${id}`;
    if (optionsCommand !== undefined) local.command(optionsCommand, name);
    if (previewCommand !== undefined)
      for (const arg of ["action", previewArg]) checkTakes(local.command(previewCommand, name), arg);
    if (saveCommand !== undefined) checkTakes(local.command(saveCommand, name), saveArgKey);
    if (manageCollectionId !== undefined) local.collection(manageCollectionId, name);
  }
}

/** A list of things and, inside each, the entries that belong to it. */
function checkCollections({ hostApi, contributes }, local) {
  const collections = contributes?.collection;
  if (!collections) return;
  check(hostApi === WORKBENCH, "collection needs API 1.7");
  check(collections.length <= 4, "more than 4 collection entries");
  for (const collection of collections) {
    const { id, itemArg, children, actions = [] } = collection;
    const name = `collection ${id}`;
    checkShape(collection, COLLECTION, name);
    const list = local.command(collection.listCommand, name);
    check(!(list.fields ?? []).some(({ required }) => required), `${name} lists without arguments`);
    if (collection.createCommand !== undefined) local.command(collection.createCommand, name);
    if (collection.deleteCommand !== undefined) {
      checkTakes(local.command(collection.deleteCommand, name), itemArg);
      // The host would ask in words of its own. A package says what is lost.
      checkShape(collection.deleteConfirm, CONFIRM, `deleteConfirm of ${name}`);
    }
    if (children !== undefined) {
      checkShape(children, CHILDREN, `children of ${name}`);
      const { parentArg, cursorArg } = children;
      const entries = local.command(children.listCommand, name);
      checkTakes(entries, parentArg);
      if (cursorArg !== undefined) checkTakes(entries, cursorArg);
      if (children.createCommand !== undefined)
        checkTakes(local.command(children.createCommand, name), parentArg);
      for (const what of ["delete", "preview"]) {
        if (children[`${what}Command`] === undefined) continue;
        checkTakes(local.command(children[`${what}Command`], name), children[`${what}Arg`]);
      }
      if (children.deleteCommand !== undefined)
        checkShape(children.deleteConfirm, CONFIRM, `deleteConfirm in ${name}`);
    }
    for (const action of actions) {
      checkShape(action, ACTION, `an action of ${name}`);
      const { command, argKey = itemArg, fixedArgs = {}, confirm } = action;
      const { fields = [] } = local.command(command, `action ${action.id}`);
      check(
        confirm !== undefined || action.destructive !== true,
        `the destructive action ${action.id} needs a confirm`,
      );
      if (confirm !== undefined) checkShape(confirm, CONFIRM, `confirm of ${action.id}`);
      for (const arg of [argKey, ...Object.keys(fixedArgs)]) checkTakes({ id: command, fields }, arg);
      if (action.seedTitleArg !== undefined) checkTakes({ id: command, fields }, action.seedTitleArg);
      check(
        action.mode !== "instant" || fields.every(
          ({ key, required }) => !required || key === argKey || Object.hasOwn(fixedArgs, key),
        ),
        `the instant action ${action.id} leaves a required field empty`,
      );
    }
    check(
      new Set(actions.map((action) => action.id)).size === actions.length,
      `two actions of ${name} have one id`,
    );
    check(
      actions.filter(({ placement }) => placement === "inline").length <= 2,
      `${name} has more than 2 inline actions`,
    );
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
      if (kind === "command") checkCommand(entry, manifest.hostApi);
      if (kind === "message.action") checkAction(entry);
      if (kind === "settings.schema") checkSettings(entry);
      if (kind === "command" || kind === "settings.schema")
        for (const field of entry.fields ?? []) {
          checkInput(field, kind, manifest.hostApi);
          checkField(field, kind, manifest.hostApi);
        }
    }
  }
  const local = readLocal(manifest.contributes);
  for (const kind of ["command", "settings.schema"])
    for (const entry of manifest.contributes?.[kind] ?? [])
      checkFieldReferences(entry, local);
  checkSections(manifest, local);
  checkCollections(manifest, local);
  return manifest;
}

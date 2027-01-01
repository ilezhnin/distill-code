import type { PluginCommandField, PluginSettingValue } from "../api/plugins";

const MAX_DYNAMIC_SELECT_VALUE_CHARS = 200;
const CONTROL_CHAR_PATTERN = /[\p{Cc}\p{Cs}]/u;

/** The words an answer is written with, in the operator's language. */
export interface CommandResultWords {
  yes: string;
  no: string;
  nothing: string;
}

/** `itemId` and `item_id` as "Item id". */
function readableKey(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isDynamicSelect(field: PluginCommandField): boolean {
  return field.type === "select" && typeof field.optionsCommand === "string";
}

function isValidDynamicSelectValue(
  value: unknown,
  allowEmpty: boolean,
): value is string {
  return (
    typeof value === "string" &&
    Array.from(value).length <= MAX_DYNAMIC_SELECT_VALUE_CHARS &&
    !CONTROL_CHAR_PATTERN.test(value) &&
    (value !== "" || allowEmpty)
  );
}

/** A value on one line: a list entry, or what stands after a key. */
function resultLine(value: unknown, words: CommandResultWords): string {
  if (value === null || value === undefined) return words.nothing;
  if (typeof value === "boolean") return value ? words.yes : words.no;
  if (typeof value === "string" || typeof value === "number") {
    return String(value);
  }
  if (Array.isArray(value)) {
    return value.length === 0
      ? words.nothing
      : value.map((entry) => resultLine(entry, words)).join(", ");
  }
  if (!isRecord(value)) return String(value);
  // A thing with a name is told by its name.
  for (const key of ["name", "label", "title"]) {
    const named = value[key];
    if (typeof named === "string" && named !== "") return named;
  }
  const members = Object.entries(value);
  return members.length === 0
    ? words.nothing
    : members
        .map(
          ([key, member]) =>
            `${readableKey(key)}: ${resultLine(member, words)}`,
        )
        .join(", ");
}

/**
 * What a command answered, as text the operator can read: a line for each
 * member, and a list entry on a line of its own. `null` when it answered
 * nothing.
 */
export function formatCommandResult(
  result: unknown,
  words: CommandResultWords,
): string | null {
  if (result === null || result === undefined) return null;
  if (Array.isArray(result)) {
    return result.length === 0
      ? words.nothing
      : result.map((entry) => `• ${resultLine(entry, words)}`).join("\n");
  }
  if (!isRecord(result)) return resultLine(result, words);
  const members = Object.entries(result);
  if (members.length === 0) return null;
  return members
    .map(([key, member]) => {
      if (Array.isArray(member) && member.length > 0) {
        const entries = member.map(
          (entry) => `  • ${resultLine(entry, words)}`,
        );
        return [`${readableKey(key)}:`, ...entries].join("\n");
      }
      return `${readableKey(key)}: ${resultLine(member, words)}`;
    })
    .join("\n");
}

export type FormValues = Record<string, PluginSettingValue | undefined>;

export function initialValues(
  fields: readonly PluginCommandField[],
  seed?: Readonly<FormValues>,
): FormValues {
  const values: FormValues = {};
  for (const field of fields) {
    const value = seed?.[field.key];
    let valid: boolean;
    if (field.type === "select") {
      if (typeof field.optionsCommand === "string") {
        valid = isValidDynamicSelectValue(value, field.allowEmpty === true);
      } else {
        const options = field.options ?? [];
        valid =
          typeof value === "string" &&
          options.some((option) => option.value === value);
      }
    } else {
      valid = typeof value === field.type;
    }
    values[field.key] = valid ? value : field.default;
  }
  return values;
}

/**
 * The `args` of a command out of what the form holds, or the field that
 * stops it: a required one left empty, or a number that is none or out of
 * its range.
 */
export function commandArgs(
  fields: readonly PluginCommandField[],
  values: FormValues,
  edited?: Readonly<FormValues>,
):
  | { ok: true; args?: Record<string, PluginSettingValue> }
  | { ok: false; field: PluginCommandField; reason: "required" | "number" } {
  const args: Record<string, PluginSettingValue> = {};
  for (const field of fields) {
    const value = values[field.key];
    if (isDynamicSelect(field) && field.type === "select") {
      const allowEmpty = field.allowEmpty === true;
      if (value === undefined) {
        if (field.required) return { ok: false, field, reason: "required" };
        continue;
      }
      if (value === "") {
        if (allowEmpty) {
          args[field.key] = "";
          continue;
        }
        if (field.required) return { ok: false, field, reason: "required" };
        continue;
      }
      if (typeof value !== "string" || value.trim() === "") {
        if (field.required) return { ok: false, field, reason: "required" };
        continue;
      }
      args[field.key] = value;
      continue;
    }

    const blank = typeof value === "string" && value.trim() === "";
    if (field.required && (value === undefined || blank)) {
      return { ok: false, field, reason: "required" };
    }
    if (value === undefined) continue;
    if (
      blank &&
      !(field.type === "string" && field.multiline && value !== "")
    ) {
      if (
        field.type === "string" &&
        edited &&
        Object.hasOwn(edited, field.key)
      ) {
        args[field.key] = "";
      }
      continue;
    }
    if (field.type === "number") {
      const number = typeof value === "number" ? value : Number(value);
      const outOfRange =
        (field.min !== undefined && number < field.min) ||
        (field.max !== undefined && number > field.max);
      if (!Number.isFinite(number) || outOfRange) {
        return { ok: false, field, reason: "number" };
      }
      args[field.key] = number;
      continue;
    }
    args[field.key] = value;
  }
  return Object.keys(args).length > 0 ? { ok: true, args } : { ok: true };
}

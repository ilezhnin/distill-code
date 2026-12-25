// What traits, budget, sleep and initiative refuse with, and how they read plain
// data. A refusal names codes, fields and ids, never what was said.

const INVALID = "A field is missing, unknown or malformed.";

export class Refusal extends Error {
  /**
   * @param {string} code
   * @param {string} message
   * @param {Record<string, unknown>} [details]
   */
  constructor(code, message, details = {}) {
    super(message);
    this.name = "Refusal";
    this.code = code;
    this.details = details;
  }
}

export const invalid = (field) =>
  new Refusal("invalid_input", INVALID, { field });

/** An unknown field is refused: a misspelt one would be ignored in silence. */
export function readObject(value, name, fields) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw invalid(name);
  }
  const unknown = Object.keys(value).find((field) => !fields.includes(field));
  if (unknown !== undefined) throw invalid(unknown);
  return value;
}

export function readList(value, name, read, max = Number.MAX_SAFE_INTEGER) {
  if (!Array.isArray(value) || value.length > max) throw invalid(name);
  return Object.freeze(Array.from(value, (item) => read(item)));
}

export function readWhole(value, name, min, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw invalid(name);
  }
  return value;
}

export function readFlag(value, name) {
  if (typeof value !== "boolean") throw invalid(name);
  return value;
}

export function readId(value, name) {
  if (typeof value !== "string" || !/^[!-~]{1,200}$/.test(value)) {
    throw invalid(name);
  }
  return value;
}

export function readOneOf(value, name, allowed) {
  if (!allowed.includes(value)) throw invalid(name);
  return value;
}

/** A saved state of another version is refused as a whole. */
export function readVersion(value, version) {
  if (value !== version) throw invalid("version");
  return version;
}

// The settings form in plugin.json is the only description of a setting: its
// defaults and bounds are read from there.

import { VoiceError } from "./errors.mjs";

function fits(field, value) {
  if (field.type === "boolean") return typeof value === "boolean";
  if (field.type === "number") {
    return (
      Number.isFinite(value) &&
      value >= (field.min ?? -Infinity) &&
      value <= (field.max ?? Infinity)
    );
  }
  return field.options.some((option) => option.value === value);
}

/**
 * The built-in voice that the settings choose. Every engine has a key of its
 * own, so that a choice stays valid while another engine speaks.
 */
export function builtInVoice(settings) {
  const { engine, qwenVoice, sileroVoice, voice, speed } = settings;
  if (engine === "qwen") return { name: qwenVoice };
  return engine === "silero" ? { name: sileroVoice } : { name: voice, speed };
}

/**
 * The whole set of settings: `values`, and the default of whatever they leave
 * out. An unknown key or a value out of bounds is refused. A field that a
 * command saves is no setting: its choice is kept in the library, and a value
 * for it is refused like an unknown key, so the settings file never gets one.
 */
export function readSettings(manifest, values = {}) {
  if (values === null || typeof values !== "object" || Array.isArray(values)) {
    throw new VoiceError("invalid_params", "settings must be an object");
  }
  const fields = manifest.contributes["settings.schema"][0].fields.filter(
    ({ saveCommand }) => saveCommand === undefined,
  );
  for (const key of Object.keys(values)) {
    if (!fields.some((field) => field.key === key)) {
      throw new VoiceError("invalid_params", "settings hold an unknown key");
    }
  }
  return Object.freeze(
    Object.fromEntries(
      fields.map((field) => {
        const value = Object.hasOwn(values, field.key) ? values[field.key] : field.default;
        if (!fits(field, value)) {
          throw new VoiceError(
            "invalid_params",
            `settings.${field.key} has a value that is not allowed`,
          );
        }
        return [field.key, value];
      }),
    ),
  );
}

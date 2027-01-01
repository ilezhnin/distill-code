// node build/manifest.mjs > plugin.json (UTF-8)
import assert from "node:assert/strict";
import { SEASONAL_EVENT_IDS } from "../src/calendar/calendar.mjs";
import { look, packs } from "../backend/catalog.mjs";
import en from "./en.json" with { type: "json" };
import es from "./es.json" with { type: "json" };

// Host descriptors carry literal strings. Localize the whole descriptor at build time.
export function manifest(locale = "en") {
  assert(["en", "es"].includes(locale), "Unsupported language");
  const text = locale === "en" ? en : es;
  assert.deepEqual(
    Object.keys(text.events).sort(),
    [...SEASONAL_EVENT_IDS].sort(),
  );
  const field = (key, group, value, extra = {}) => ({
    key,
    label: text[key],
    group,
    type: typeof value,
    default: value,
    ...extra,
  });
  const minutes = { min: 1, max: 120, step: 1 };
  const fraction = {
    min: 0,
    max: 1,
    step: 0.01,
    control: "slider",
    displayFormat: "percent",
  };
  const fields = [
    field("mode", text.title, "off", {
      type: "select",
      options: Object.entries(text.modes).map(([value, label]) => ({
        value,
        label,
      })),
    }),
    field("manualEvent", text.title, "none", {
      label: text.occasion,
      type: "select",
      visibleWhen: { key: "mode", is: "manual" },
      options: [
        { value: "none", label: text.chooseOccasion },
        ...SEASONAL_EVENT_IDS.map((value) => ({
          value,
          label: text.events[value],
        })),
      ],
    }),
    field("atmosphere", text.customize, true),
    field("surfaceDecoration", text.customize, true),
    field("avatarDecoration", text.customize, true),
    field("intensity", text.customize, 0.5, fraction),
    field("rareScenes", text.frequency, true),
    field("minMinutes", text.frequency, 5, minutes),
    field("maxMinutes", text.frequency, 10, minutes),
    field("soundEnabled", text.sound, false),
    field("volume", text.sound, 0.5, fraction),
    ...SEASONAL_EVENT_IDS.map((id) =>
      field(`exclude-${id}`, text.exclusions, false, {
        label: text.events[id],
      }),
    ),
  ];
  const groupOptions = {
    [text.exclusions]: {
      collapsible: true,
      defaultOpen: false,
      summaryLabel: text.excludedSummary,
    },
  };
  const result = {
    id: "seasonal",
    version: "0.1.3",
    name: text.title,
    description: text.description,
    hostApi: "^1.7",
    minApp: "0.6.5",
    dataSchema: 1,
    locales: [locale],
    backend: { kind: "node", entry: "backend/index.mjs" },
    permissions: ["decoration.render", "decoration.completion"],
    contributes: {
      "decoration.pack": [{ id: "paper", format: "DecorationPack/1" }],
      "settings.schema": [{ id: "settings", fields, groupOptions }],
    },
  };
  for (const { key, label, group } of fields) {
    assert(
      /^[A-Za-z0-9_-]{1,40}$/.test(key) && label && group && group.length <= 40,
    );
  }
  assert(
    typeof text.excludedSummary === "string" &&
      text.excludedSummary.trim() === text.excludedSummary &&
      text.excludedSummary.length >= 1 &&
      text.excludedSummary.length <= 40 &&
      !/[\p{Cc}\p{Cf}]/u.test(text.excludedSummary),
  );
  for (const row of packs) {
    const selected = look(row, result);
    assert.equal(selected.packId, row.packId);
    assert(
      selected.label.trim() === selected.label &&
        [...selected.label].length <= 80,
    );
    assert(!/[\p{Cc}\p{Cf}<>]/u.test(selected.label));
  }
  return result;
}

if (import.meta.main) console.log(JSON.stringify(manifest(), null, 2));

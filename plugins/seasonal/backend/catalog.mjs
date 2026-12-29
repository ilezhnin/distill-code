import { SEASONAL_EVENT_IDS } from "../src/calendar/calendar.mjs";

export const WINTER = "christmas-and-new-year";
const winter = {
  ambient: ["w-ambient", "Ambient", "Ambiente"],
  buildup: ["w-buildup", "Buildup", "Preparativos"],
  celebration: ["w-celebration"],
  "new-year-countdown": [
    "w-new-year-countdown",
    "Countdown",
    "Cuenta regresiva",
  ],
  "new-year": ["w-new-year", "New Year", "Año Nuevo"],
  afterglow: [
    "w-afterglow",
    "After the celebration",
    "Después de la celebración",
  ],
};

export function fileId(id) {
  return (
    typeof id === "string" &&
    /^[a-z0-9-]{1,32}$/.test(id) &&
    !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/.test(id)
  );
}

export function checkSlug(id) {
  if (!fileId(id)) throw new Error("Invalid resource name");
}

export const packs = SEASONAL_EVENT_IDS.flatMap((id) =>
  id === WINTER
    ? Object.entries(winter).map(([stage, [packId]]) => ({ id, stage, packId }))
    : [{ id, stage: "celebration", packId: id }],
);
for (const { packId } of packs) checkSlug(packId);
if (
  packs.length !== 26 ||
  new Set(packs.map((row) => row.packId)).size !== 26
) {
  throw new Error("Incomplete or duplicate seasonal pack identifiers");
}

export function look(event, manifest) {
  if (!event) return null;
  const { id, stage } = event;
  // Monthly occasions have one drawing for automatic ambient and manual celebration.
  const row = packs.find(
    (item) =>
      item.id === id &&
      (item.stage === stage || (id !== WINTER && stage === "ambient")),
  );
  if (!row) throw new Error("Unknown occasion or stage");
  const fields = manifest.contributes["settings.schema"][0].fields;
  const choices = fields.find((field) => field.key === "manualEvent").options;
  const { label } = choices.find((option) => option.value === id);
  const suffix =
    stage === "celebration"
      ? ""
      : ` · ${winter[stage][manifest.locales[0] === "es" ? 2 : 1]}`;
  return { packId: row.packId, label: label + suffix };
}

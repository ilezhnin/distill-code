import { z } from "zod";
import { SEASONAL_EVENT_IDS } from "./calendar";

export const SEASONAL_STORAGE_KEY = "flock:seasonal-themes:v1";

const eventId = z.enum(SEASONAL_EVENT_IDS);
const unitInterval = z.number().min(0).max(1);
const minutes = z.number().int().min(1).max(120);
const frequency = z
  .tuple([minutes, minutes])
  .refine(
    ([min, max]) => min <= max,
    "Minimum frequency interval exceeds maximum",
  )
  .readonly();

export const seasonalPreferencesSchema = z
  .object({
    mode: z.enum(["off", "automatic", "manual"]).default("off"),
    manualEvent: eventId.nullable().default(null),
    optedOut: z
      .array(eventId)
      .transform((ids) => [...new Set(ids)])
      .readonly()
      .default([]),
    atmosphere: z.boolean().default(true),
    surfaceDecoration: z.boolean().default(true),
    avatarDecoration: z.boolean().default(true),
    rareScenes: z.boolean().default(true),
    intensity: unitInterval.default(0.5),
    frequencyMinutes: frequency.default([5, 10]),
    soundEnabled: z.boolean().default(false),
    volume: unitInterval.default(0.5),
  })
  .readonly();

export type SeasonalPreferences = z.output<typeof seasonalPreferencesSchema>;
export const DEFAULT_SEASONAL_PREFERENCES = seasonalPreferencesSchema.parse({});

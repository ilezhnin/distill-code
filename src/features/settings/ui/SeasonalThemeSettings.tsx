import { ChevronDown } from "lucide-react";
import { useId, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { getNotificationPrefs } from "@/features/settings/lib/notificationPrefs";
import {
  NOTIFICATION_SOUNDS,
  SILENT_NOTIFICATION_SOUND,
} from "@/shared/notifications/notificationSounds";
import {
  SEASONAL_EVENT_IDS,
  type SeasonalEvent,
  updateSeasonalPreferences,
  useSeasonalThemes,
} from "@/shared/seasonal";
import { Button } from "@/shared/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/shared/ui/collapsible";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/ui/select";
import { SettingsRow } from "@/shared/ui/settings-row";
import { SettingsSection } from "@/shared/ui/settings-section";
import { Switch } from "@/shared/ui/switch";

const MODES = ["off", "automatic", "manual"] as const;
const EFFECTS = [
  "atmosphere",
  "surfaceDecoration",
  "avatarDecoration",
  "rareScenes",
] as const;

function getInAppCompletionSound() {
  const { enabled, inApp, inAppSound } = getNotificationPrefs();
  return enabled && inApp ? inAppSound : SILENT_NOTIFICATION_SOUND;
}

function canDesktopCompletionSound() {
  const { enabled, desktop, desktopSound } = getNotificationPrefs();
  return enabled && desktop && desktopSound !== SILENT_NOTIFICATION_SOUND;
}

function subscribeToNotificationSettings(refresh: () => void) {
  window.addEventListener("storage", refresh);
  window.addEventListener("focus", refresh);
  return () => {
    window.removeEventListener("storage", refresh);
    window.removeEventListener("focus", refresh);
  };
}

function RangeSetting({
  label,
  value,
  formattedValue,
  min,
  max,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  formattedValue: string;
  min: number;
  max: number;
  disabled?: boolean;
  onChange: (value: number) => void;
}) {
  return (
    <SettingsRow
      label={label}
      density="compact"
      action={({ labelId }) => (
        <div className="flex items-center gap-2">
          <input
            type="range"
            className="w-20 accent-primary focus-visible:outline-ring sm:w-28"
            aria-labelledby={labelId}
            aria-valuetext={formattedValue}
            disabled={disabled}
            min={min}
            max={max}
            value={value}
            onChange={(event) => onChange(event.currentTarget.valueAsNumber)}
          />
          <span
            aria-hidden="true"
            className="min-w-12 text-right text-xs tabular-nums text-muted-foreground"
          >
            {formattedValue}
          </span>
        </div>
      )}
    />
  );
}

export function SeasonalThemeSettings() {
  const { t, i18n } = useTranslation("settings", {
    keyPrefix: "appearance.seasonal",
  });
  const titleId = useId();
  const { preferences, current, upcoming } = useSeasonalThemes();
  const { mode, manualEvent, optedOut, frequencyMinutes, soundEnabled } =
    preferences;
  const inAppSound = useSyncExternalStore(
    subscribeToNotificationSettings,
    getInAppCompletionSound,
    () => SILENT_NOTIFICATION_SOUND,
  );
  const inAppAudible = inAppSound !== SILENT_NOTIFICATION_SOUND;
  const desktopAudible = useSyncExternalStore(
    subscribeToNotificationSettings,
    canDesktopCompletionSound,
    () => false,
  );
  const notificationsSilent = !inAppAudible && !desktopAudible;
  const locale = i18n.resolvedLanguage ?? i18n.language;
  const percent = new Intl.NumberFormat(locale, { style: "percent" });
  const minutes = new Intl.NumberFormat(locale, {
    style: "unit",
    unit: "minute",
  });
  const [minimum, maximum] = frequencyMinutes;

  function eventName(event: SeasonalEvent) {
    const name = t(`events.${event.id}`);
    return event.stage === "celebration"
      ? name
      : t("eventStage", { event: name, stage: t(`stages.${event.stage}`) });
  }

  function soundDescription() {
    if (notificationsSilent) return t("silentNotifications");
    if (soundEnabled && current) {
      if (preferences.volume === 0) return t("zeroSoundVolume");
      const event = t(`events.${current.id}`);
      if (!desktopAudible) return t("activeSoundInApp", { event });
      if (!inAppAudible) return t("activeSoundDesktop", { event });
      return t("activeSound", { event });
    }
    // Windows toasts cannot play the bundled sounds, only the seasonal cue.
    if (!inAppAudible) return t("ordinarySoundDesktop");
    const ordinarySound = NOTIFICATION_SOUNDS.find(
      ({ id }) => id === inAppSound,
    );
    if (!ordinarySound) throw new Error("Unknown in-app notification sound");
    return t("ordinarySound", {
      sound: i18n.t(`settings:${ordinarySound.labelKey}`),
    });
  }

  return (
    <SettingsSection title={t("title")} titleId={titleId}>
      <SettingsRow
        label={t("mode")}
        action={({ labelId }) => (
          <Select
            value={mode}
            onValueChange={(value) => {
              const nextMode = MODES.find((option) => option === value);
              if (nextMode) updateSeasonalPreferences({ mode: nextMode });
            }}
          >
            <SelectTrigger aria-labelledby={labelId}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {MODES.map((option) => (
                <SelectItem key={option} value={option}>
                  {t(`modes.${option}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      />

      {mode !== "off" && (
        <>
          {mode === "manual" && (
            <SettingsRow
              label={t("occasion")}
              layout="stacked"
              action={({ labelId }) => (
                <Select
                  value={manualEvent ?? ""}
                  onValueChange={(value) => {
                    const event = SEASONAL_EVENT_IDS.find((id) => id === value);
                    if (event)
                      updateSeasonalPreferences({ manualEvent: event });
                  }}
                >
                  <SelectTrigger
                    aria-labelledby={labelId}
                    className="max-w-full"
                  >
                    <SelectValue placeholder={t("chooseOccasion")} />
                  </SelectTrigger>
                  <SelectContent>
                    {SEASONAL_EVENT_IDS.map((id) => (
                      <SelectItem key={id} value={id}>
                        {t(`events.${id}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          )}
          <div role="status" className="divide-y divide-border">
            <SettingsRow
              label={t("active")}
              description={
                current
                  ? eventName(current)
                  : manualEvent && mode === "manual"
                    ? t("occasionExcluded")
                    : t("noOccasion")
              }
            />
            {mode === "automatic" && (
              <SettingsRow
                label={t("next")}
                description={
                  upcoming
                    ? t("nextChange", {
                        event: upcoming.event
                          ? eventName(upcoming.event)
                          : t("noOccasion"),
                        date: new Intl.DateTimeFormat(locale, {
                          dateStyle: "medium",
                          timeStyle: "short",
                        }).format(upcoming.at),
                      })
                    : t("noChange")
                }
              />
            )}
          </div>
          <SettingsRow
            label={t("sound")}
            description={soundDescription()}
            action={({ labelId, descriptionId }) => (
              <Switch
                aria-labelledby={labelId}
                aria-describedby={descriptionId}
                checked={soundEnabled}
                disabled={notificationsSilent}
                onCheckedChange={(checked) =>
                  updateSeasonalPreferences({ soundEnabled: checked })
                }
              />
            )}
          />
          {soundEnabled && (
            <RangeSetting
              label={t("volume")}
              min={0}
              max={100}
              disabled={notificationsSilent}
              value={Math.round(preferences.volume * 100)}
              formattedValue={percent.format(preferences.volume)}
              onChange={(value) =>
                updateSeasonalPreferences({ volume: value / 100 })
              }
            />
          )}
          <SettingsRow
            label={t("exclusions")}
            action={({ labelId }) => (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    aria-describedby={labelId}
                    rightIcon={<ChevronDown aria-hidden="true" />}
                  >
                    {t("excluded", { count: optedOut.length })}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="end"
                  className="max-h-(--radix-dropdown-menu-content-available-height) overflow-y-auto"
                >
                  {SEASONAL_EVENT_IDS.map((id) => (
                    <DropdownMenuCheckboxItem
                      key={id}
                      checked={optedOut.includes(id)}
                      onSelect={(event) => event.preventDefault()}
                      onCheckedChange={(checked) =>
                        updateSeasonalPreferences({
                          optedOut: checked
                            ? [...optedOut, id]
                            : optedOut.filter((item) => item !== id),
                        })
                      }
                    >
                      {t(`events.${id}`)}
                    </DropdownMenuCheckboxItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          />
          <Collapsible>
            <SettingsRow
              label={t("customize")}
              action={({ labelId }) => (
                <CollapsibleTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    className="group"
                    aria-describedby={labelId}
                    rightIcon={
                      <ChevronDown
                        aria-hidden="true"
                        className="group-aria-expanded:rotate-180"
                      />
                    }
                  >
                    {t("customizeAction")}
                  </Button>
                </CollapsibleTrigger>
              )}
            />
            <CollapsibleContent className="divide-y divide-border">
              {EFFECTS.map((key) => (
                <SettingsRow
                  key={key}
                  label={t(key)}
                  density="compact"
                  action={({ labelId }) => (
                    <Switch
                      aria-labelledby={labelId}
                      checked={preferences[key]}
                      onCheckedChange={(checked) =>
                        updateSeasonalPreferences({ [key]: checked })
                      }
                    />
                  )}
                />
              ))}
              <RangeSetting
                label={t("intensity")}
                min={0}
                max={100}
                value={Math.round(preferences.intensity * 100)}
                formattedValue={percent.format(preferences.intensity)}
                onChange={(value) =>
                  updateSeasonalPreferences({ intensity: value / 100 })
                }
              />
              {preferences.rareScenes && (
                <fieldset className="min-w-0 divide-y divide-border">
                  <legend className="sr-only">{t("frequency")}</legend>
                  <RangeSetting
                    label={t("minimumInterval")}
                    min={1}
                    max={maximum}
                    value={minimum}
                    formattedValue={minutes.format(minimum)}
                    onChange={(value) =>
                      updateSeasonalPreferences({
                        frequencyMinutes: [value, maximum],
                      })
                    }
                  />
                  <RangeSetting
                    label={t("maximumInterval")}
                    min={minimum}
                    max={120}
                    value={maximum}
                    formattedValue={minutes.format(maximum)}
                    onChange={(value) =>
                      updateSeasonalPreferences({
                        frequencyMinutes: [minimum, value],
                      })
                    }
                  />
                </fieldset>
              )}
            </CollapsibleContent>
          </Collapsible>
        </>
      )}
    </SettingsSection>
  );
}

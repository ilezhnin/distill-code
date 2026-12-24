import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setNotificationPrefs } from "@/features/settings/lib/notificationPrefs";
import { i18n } from "@/shared/i18n";
import { SILENT_NOTIFICATION_SOUND } from "@/shared/notifications/notificationSounds";
import {
  SEASONAL_STORAGE_KEY,
  updateSeasonalPreferences,
} from "@/shared/seasonal";
import { ThemeProvider } from "@/shared/theme/ThemeProvider";
import { AppearanceSettings } from "./AppearanceSettings";

function renderAppearance() {
  return render(
    <ThemeProvider>
      <AppearanceSettings />
    </ThemeProvider>,
  );
}

function select(label: string, option: string) {
  fireEvent.keyDown(screen.getByRole("combobox", { name: label }), {
    key: "Enter",
  });
  fireEvent.click(screen.getByRole("option", { name: option }));
}

function customize() {
  fireEvent.click(screen.getByRole("button", { name: "Customize" }));
}

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 23, 12));
});

afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

describe("seasonal appearance settings", () => {
  it("shows automatic changes and re-resolves after an exclusion", () => {
    renderAppearance();
    expect(screen.getByRole("combobox", { name: "Mode" })).toHaveTextContent(
      "Off",
    );
    expect(screen.queryByText("Active occasion")).not.toBeInTheDocument();
    select("Mode", "Automatic");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Christmas and New Year · Buildup",
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "Next automatic change",
    );
    expect(screen.getByRole("status")).toHaveTextContent("Dec 24, 2026");
    const sound = screen.getByRole("switch", { name: "Seasonal sounds" });
    expect(sound).toBeVisible();
    expect(sound).not.toBeChecked();
    expect(sound).toHaveAccessibleDescription(/your selected in-app sound/i);
    fireEvent.click(sound);
    expect(sound).toBeChecked();
    expect(sound).toHaveAccessibleDescription(/Christmas and New Year/i);
    expect(sound).toHaveAccessibleDescription(/in the background/i);

    fireEvent.keyDown(screen.getByRole("button", { name: "0 excluded" }), {
      key: "Enter",
    });
    fireEvent.click(
      screen.getByRole("menuitemcheckbox", { name: "Christmas and New Year" }),
    );
    expect(
      screen.getByRole("menuitemcheckbox", { name: "Christmas and New Year" }),
    ).toHaveAttribute("aria-checked", "true");
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(screen.getByRole("status")).toHaveTextContent("No active occasion");
    expect(sound).toBeChecked();
    expect(sound).toHaveAccessibleDescription(/your selected in-app sound/i);
  });

  it("preserves manual selection, separate effects, base theme and accent through Off", () => {
    localStorage.setItem("goose-theme-mode", "dark");
    localStorage.setItem("goose-primary-color", "#e03060");
    renderAppearance();
    select("Mode", "Manual");
    select("Occasion", "Sakura");
    expect(screen.getByRole("status")).toHaveTextContent("Sakura");
    expect(screen.queryByText("Next automatic change")).not.toBeInTheDocument();
    customize();

    fireEvent.click(
      screen.getByRole("switch", { name: "Atmospheric effects" }),
    );
    fireEvent.change(
      screen.getByRole("slider", { name: "Maximum time between scenes" }),
      {
        target: { value: "25" },
      },
    );
    fireEvent.click(screen.getByRole("switch", { name: "Occasional scenes" }));
    expect(
      screen.queryByRole("slider", { name: "Maximum time between scenes" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("switch", { name: "Avatar decorations" }),
    ).toBeChecked();

    select("Mode", "Off");
    select("Mode", "Manual");
    expect(
      screen.getByRole("combobox", { name: "Occasion" }),
    ).toHaveTextContent("Sakura");
    customize();
    expect(
      screen.getByRole("switch", { name: "Atmospheric effects" }),
    ).not.toBeChecked();
    expect(
      screen.getByRole("switch", { name: "Surface decorations" }),
    ).toBeChecked();
    expect(
      screen.getByRole("switch", { name: "Occasional scenes" }),
    ).not.toBeChecked();
    fireEvent.click(screen.getByRole("switch", { name: "Occasional scenes" }));
    expect(
      screen.getByRole("slider", { name: "Maximum time between scenes" }),
    ).toHaveValue("25");
    expect(localStorage.getItem("goose-theme-mode")).toBe("dark");
    expect(localStorage.getItem("goose-primary-color")).toBe("#e03060");
  });

  const flags = [true, false];
  const channelSettings = flags.flatMap((enabled) =>
    flags.flatMap((inApp) =>
      flags.flatMap((desktop) =>
        flags.flatMap((inAppSilent) =>
          flags.map((desktopSilent) => ({
            enabled,
            inApp,
            desktop,
            inAppSilent,
            desktopSilent,
          })),
        ),
      ),
    ),
  );

  it.each(
    channelSettings,
  )("enables the sound controls only when a channel can play them: %o", ({
    inAppSilent,
    desktopSilent,
    ...channels
  }) => {
    updateSeasonalPreferences({
      mode: "automatic",
      soundEnabled: true,
      volume: 0.5,
    });
    setNotificationPrefs({
      ...channels,
      ...(inAppSilent && { inAppSound: SILENT_NOTIFICATION_SOUND }),
      ...(desktopSilent && { desktopSound: SILENT_NOTIFICATION_SOUND }),
    });
    renderAppearance();
    const sound = screen.getByRole("switch", { name: "Seasonal sounds" });
    const volume = screen.getByRole("slider", {
      name: "Seasonal sound volume",
    });
    const inApp = channels.enabled && channels.inApp && !inAppSilent;
    const desktop = channels.enabled && channels.desktop && !desktopSilent;

    if (inApp || desktop) {
      expect(sound).toBeEnabled();
      expect(volume).toBeEnabled();
    } else {
      expect(sound).toBeDisabled();
      expect(volume).toBeDisabled();
    }
    expect(sound).toHaveAccessibleDescription(
      inApp && desktop
        ? /play the Christmas and New Year cue in the app and.*in the background/
        : inApp
          ? /^In-app .* play the Christmas and New Year cue\. Desktop notifications are off or silent/
          : desktop
            ? /^Desktop .* play the Christmas and New Year cue in the background.*In-app notifications are off or silent/
            : /muted by your notification settings/,
    );
  });

  it("turns the background cue on when only desktop notifications sound", () => {
    updateSeasonalPreferences({ mode: "automatic" });
    setNotificationPrefs({ inApp: false });
    renderAppearance();
    const sound = screen.getByRole("switch", { name: "Seasonal sounds" });
    expect(sound).not.toBeChecked();
    expect(sound).toHaveAccessibleDescription(
      "Desktop notifications make no sound without a seasonal cue.",
    );
    fireEvent.click(sound);
    expect(sound).toBeChecked();
    fireEvent.change(
      screen.getByRole("slider", { name: "Seasonal sound volume" }),
      { target: { value: "30" } },
    );
    const saved = localStorage.getItem(SEASONAL_STORAGE_KEY);
    expect(JSON.parse(saved ?? "{}")).toMatchObject({
      soundEnabled: true,
      volume: 0.3,
    });
  });

  it("describes the background cue in Spanish", async () => {
    await i18n.changeLanguage("es");
    updateSeasonalPreferences({ mode: "automatic", soundEnabled: true });
    renderAppearance();
    const sound = screen.getByRole("switch", { name: "Sonidos de temporada" });
    expect(sound).toHaveAccessibleDescription(/en segundo plano/);
    expect(sound).not.toHaveAccessibleDescription(/silenciosas/);
  });

  it("keeps the saved sound and volume while every channel is silent", () => {
    updateSeasonalPreferences({
      mode: "manual",
      soundEnabled: true,
      volume: 0.35,
    });
    setNotificationPrefs({
      inAppSound: SILENT_NOTIFICATION_SOUND,
      desktopSound: SILENT_NOTIFICATION_SOUND,
    });
    renderAppearance();
    const sound = screen.getByRole("switch", { name: "Seasonal sounds" });
    const volume = screen.getByRole("slider", {
      name: "Seasonal sound volume",
    });
    expect(sound).toBeDisabled();
    expect(sound).toBeChecked();
    expect(volume).toBeDisabled();
    expect(volume).toHaveValue("35");
    expect(sound).toHaveAccessibleDescription(
      /muted by your notification settings/,
    );
    act(() => {
      localStorage.removeItem("flock:notifications");
      window.dispatchEvent(new Event("focus"));
    });
    expect(sound).toBeEnabled();
    expect(volume).toBeEnabled();
    expect(volume).toHaveValue("35");
  });

  it("renders the occasion, state and controls in Spanish", async () => {
    await i18n.changeLanguage("es");
    updateSeasonalPreferences({ mode: "manual", manualEvent: "earth-day" });
    renderAppearance();
    expect(
      screen.getByRole("heading", { name: "Temas de temporada" }),
    ).toBeVisible();
    expect(screen.getByRole("combobox", { name: "Ocasión" })).toHaveTextContent(
      "Día de la Tierra",
    );
    expect(screen.getByRole("status")).toHaveTextContent("Día de la Tierra");
  });
});

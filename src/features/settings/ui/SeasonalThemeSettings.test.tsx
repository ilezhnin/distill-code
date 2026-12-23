import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setNotificationPrefs } from "@/features/settings/lib/notificationPrefs";
import { i18n } from "@/shared/i18n";
import { SILENT_NOTIFICATION_SOUND } from "@/shared/notifications/notificationSounds";
import { updateSeasonalPreferences } from "@/shared/seasonal";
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

  it("keeps the saved sound and volume while in-app notifications are silent", () => {
    updateSeasonalPreferences({
      mode: "manual",
      soundEnabled: true,
      volume: 0.35,
    });
    setNotificationPrefs({ inAppSound: SILENT_NOTIFICATION_SOUND });
    renderAppearance();
    customize();
    const sound = screen.getByRole("switch", { name: "Seasonal sounds" });
    const volume = screen.getByRole("slider", {
      name: "Seasonal sound volume",
    });
    expect(sound).toBeDisabled();
    expect(sound).toBeChecked();
    expect(volume).toBeDisabled();
    expect(volume).toHaveValue("35");
    expect(sound).toHaveAccessibleDescription(
      /muted by your in-app notification settings/,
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

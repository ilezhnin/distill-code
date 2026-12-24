import { act, cleanup, render, screen } from "@testing-library/react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setNotificationPrefs } from "@/features/settings/lib/notificationPrefs";
import { OPEN_SETTINGS_EVENT } from "@/features/settings/lib/settingsEvents";
import { flushFlockDocuments } from "@/shared/lib/flockDocument";
import { ThemeProvider } from "@/shared/theme/ThemeProvider";
import { Toaster } from "@/shared/ui/sonner";
import type {
  ProviderAccount,
  ProviderAccountStatus,
} from "../api/providerAccounts";
import { useProviderAccountsStore } from "../stores/providerAccountsStore";
import { ResetExpiryReminder } from "./ResetExpiryReminder";

const TITLE = "Unused resets expire soon";
const HOUR = 3_600_000;
const start = new Date(2026, 11, 20, 10, 0).getTime();
const expiry = new Date(2026, 11, 24, 23, 59).getTime();

function account(id: string): ProviderAccount {
  return {
    id,
    providerId: "claude-acp",
    label: id,
    authMethod: "oauth",
    enabled: true,
    autoSwitch: true,
    createdAt: 0,
    updatedAt: 0,
  };
}

function status(
  accountId: string,
  expiresAt: number | null,
): ProviderAccountStatus {
  return {
    accountId,
    providerId: "claude-acp",
    state: "ready",
    subscription: null,
    accountLabel: `${accountId}@example.com`,
    limits: [],
    resetTokens: {
      available: expiresAt === null ? 0 : 1,
      supported: true,
      expiresAt,
      credits:
        expiresAt === null
          ? []
          : [
              {
                id: `grant-${accountId}`,
                resetType: "weekly",
                status: "available",
                usesLeft: 1,
                grantedAt: null,
                expiresAt,
                title: null,
                description: null,
              },
            ],
    },
    credits: null,
    lastUpdatedAt: Date.now(),
    lastAttemptAt: Date.now(),
    stale: false,
    error: null,
  };
}

/** Sonner takes a dismissed toast down in two steps, a render apart. */
async function settle() {
  await act(() => vi.advanceTimersByTimeAsync(500));
  await act(() => vi.advanceTimersByTimeAsync(500));
}

/** One push of the host's account statuses. */
async function pushStatuses(resets: Record<string, number | null>) {
  act(() => {
    useProviderAccountsStore.setState({
      accounts: Object.keys(resets).map(account),
      statuses: Object.fromEntries(
        Object.entries(resets).map(([id, at]) => [id, status(id, at)]),
      ),
    });
  });
  await settle();
}

async function openApp() {
  const view = render(
    <ThemeProvider>
      <ResetExpiryReminder />
      <Toaster />
    </ThemeProvider>,
  );
  await settle();
  return view;
}

async function closeReminder() {
  act(() => screen.getByRole("button", { name: "Close toast" }).click());
  await settle();
}

describe("ResetExpiryReminder", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: start });
    window.localStorage.clear();
    useProviderAccountsStore.setState({ accounts: [], statuses: {} });
  });

  afterEach(async () => {
    toast.dismiss();
    await settle();
    cleanup();
    vi.useRealTimers();
  });

  it("stays on screen until it is closed by hand", async () => {
    await openApp();
    await pushStatuses({ first: expiry, second: expiry });

    expect(screen.getAllByText(TITLE)).toHaveLength(1);
    expect(screen.getByText(/first@example\.com/)).toBeInTheDocument();
    expect(screen.getByText(/second@example\.com/)).toBeInTheDocument();
    expect(
      screen.getAllByText(/^Weekly reset: expires Dec 24, 2026/),
    ).toHaveLength(2);

    await act(() => vi.advanceTimersByTimeAsync(5 * HOUR));
    expect(screen.getByText(TITLE)).toBeInTheDocument();

    await closeReminder();
    expect(screen.queryByText(TITLE)).not.toBeInTheDocument();
  });

  it("comes once a day, across status updates and restarts", async () => {
    const app = await openApp();
    await pushStatuses({ first: expiry });
    await closeReminder();
    await pushStatuses({ first: expiry });
    expect(screen.queryByText(TITLE)).not.toBeInTheDocument();

    await flushFlockDocuments();
    app.unmount();
    await openApp();
    await pushStatuses({ first: expiry });
    expect(screen.queryByText(TITLE)).not.toBeInTheDocument();

    vi.setSystemTime(start + 24 * HOUR);
    await pushStatuses({ first: expiry });
    expect(screen.getByText(TITLE)).toBeInTheDocument();
  });

  it("waits until a week before the expiry", async () => {
    await openApp();
    await pushStatuses({ first: start + 8 * 24 * HOUR });
    expect(screen.queryByText(TITLE)).not.toBeInTheDocument();
  });

  it("drops a reset once it is used, and leaves with the last one", async () => {
    await openApp();
    await pushStatuses({ first: expiry, second: expiry });
    await pushStatuses({ first: null, second: expiry });
    expect(screen.queryByText(/first@example\.com/)).not.toBeInTheDocument();
    expect(screen.getByText(/second@example\.com/)).toBeInTheDocument();

    await pushStatuses({ first: null, second: null });
    expect(screen.queryByText(TITLE)).not.toBeInTheDocument();
  });

  it("opens the accounts from View and closes", async () => {
    const opened = vi.fn();
    window.addEventListener(OPEN_SETTINGS_EVENT, opened);
    await openApp();
    await pushStatuses({ first: expiry });
    act(() => screen.getByRole("button", { name: "View" }).click());
    await settle();
    window.removeEventListener(OPEN_SETTINGS_EVENT, opened);
    expect(opened.mock.calls[0][0].detail).toEqual({ section: "providers" });
    expect(screen.queryByText(TITLE)).not.toBeInTheDocument();
  });

  it("stays quiet while notifications are off", async () => {
    setNotificationPrefs({ enabled: false });
    await openApp();
    await pushStatuses({ first: expiry });
    expect(screen.queryByText(TITLE)).not.toBeInTheDocument();
  });
});

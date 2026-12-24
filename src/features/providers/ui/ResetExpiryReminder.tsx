import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { getNotificationPrefs } from "@/features/settings/lib/notificationPrefs";
import { requestOpenSettings } from "@/features/settings/lib/settingsEvents";
import { useLocaleFormatting } from "@/shared/i18n";
import { flockDocument } from "@/shared/lib/flockDocument";
import { ToastActionButton } from "@/shared/ui/sonner";
import type {
  ProviderAccount,
  ProviderAccountStatus,
} from "../api/providerAccounts";
import { expiringResets, type ExpiringReset } from "../lib/resetTokens";
import { providerDisplayName } from "../providerCatalog";
import { useProviderAccountsStore } from "../stores/providerAccountsStore";
import { resetTokenText } from "./ResetTokenList";

const TOAST_ID = "reset-expiry";

/** The resets the operator was reminded of on one local calendar day. */
interface RemindedResets {
  day: string;
  resets: string[];
}

const storage = flockDocument<RemindedResets>({
  path: "state/reset-expiry-reminder.json",
  legacyStorageKey: "flock:reset-expiry-reminder",
  parse: (raw) => {
    const { day, resets } = (raw ?? {}) as Partial<RemindedResets>;
    return {
      day: typeof day === "string" ? day : "",
      resets: Array.isArray(resets)
        ? resets.filter((id) => typeof id === "string")
        : [],
    };
  },
  serialize: (value) => value,
});

interface AccountExpiringReset extends ExpiringReset {
  /** One reminder a day is kept per account and kind of reset. */
  id: string;
  account: string;
}

function accountExpiringResets(
  accounts: ProviderAccount[],
  statuses: Record<string, ProviderAccountStatus>,
): AccountExpiringReset[] {
  return accounts.flatMap((account) => {
    const status = statuses[account.id];
    const name = status?.accountLabel || account.label;
    return expiringResets(status).map((reset) => ({
      ...reset,
      id: `${account.id}:${reset.kind}`,
      account: `${providerDisplayName(account.providerId)} · ${name}`,
    }));
  });
}

function localDay(now = new Date()): string {
  return `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
}

/** Reads the store itself, so a reminder left open drops a used reset. */
function ExpiringResetList() {
  const { t } = useTranslation("settings");
  const { formatDate } = useLocaleFormatting();
  const accounts = useProviderAccountsStore((state) => state.accounts);
  const statuses = useProviderAccountsStore((state) => state.statuses);
  return (
    <ul className="space-y-1.5">
      {accountExpiringResets(accounts, statuses).map((reset) => (
        <li key={reset.id}>
          <p className="break-words">{reset.account}</p>
          <p>
            {t("accounts.resetExpiry.item", {
              name: resetTokenText(t, reset).name,
              date: formatDate(reset.expiresAt, {
                dateStyle: "medium",
                timeStyle: "short",
              }),
            })}
          </p>
        </li>
      ))}
    </ul>
  );
}

/**
 * Reminds the operator once a day of resets that expire within a week. The
 * toast has no timer: it stays until it is closed or its resets are gone.
 *
 * The host pushes account statuses every few minutes, so a new day is noticed
 * without a clock of its own.
 */
export function ResetExpiryReminder() {
  const { t } = useTranslation("settings");
  const accounts = useProviderAccountsStore((state) => state.accounts);
  const statuses = useProviderAccountsStore((state) => state.statuses);
  const [reminded, setReminded] = useState<RemindedResets | null>(null);

  useEffect(() => {
    let cancelled = false;
    void storage
      .read()
      .catch((error: unknown) => {
        console.error("Could not load reset expiry reminders", error);
        return null;
      })
      .then((stored) => {
        if (!cancelled) setReminded(stored ?? { day: "", resets: [] });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!reminded) return;
    const expiring = accountExpiringResets(accounts, statuses);
    if (!expiring.length) {
      toast.dismiss(TOAST_ID);
      return;
    }
    if (!getNotificationPrefs().enabled) return;
    const day = localDay();
    const today = reminded.day === day ? reminded.resets : [];
    const due = expiring.filter((reset) => !today.includes(reset.id));
    if (!due.length) return;
    const next = { day, resets: [...today, ...due.map((reset) => reset.id)] };
    setReminded(next);
    storage.write(next);
    toast.warning(t("accounts.resetExpiry.title"), {
      id: TOAST_ID,
      description: <ExpiringResetList />,
      duration: Number.POSITIVE_INFINITY,
      closeButton: true,
      classNames: { icon: "text-warning" },
      action: (
        <ToastActionButton
          onClick={() => {
            toast.dismiss(TOAST_ID);
            requestOpenSettings("providers");
          }}
        >
          {t("accounts.resetExpiry.view")}
        </ToastActionButton>
      ),
    });
  }, [accounts, statuses, reminded, t]);

  return null;
}

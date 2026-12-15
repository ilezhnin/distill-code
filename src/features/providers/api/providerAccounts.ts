import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { ProviderCreditBalance } from "@/features/status/lib/rateLimitTypes";

export type ProviderAccountAuthMethod = "oauth" | "api_key";

/**
 * How a provider's accounts are connected. It names the flow the app already
 * runs for the provider: a browser sign-in of its CLI or a saved key for the
 * accounts Flock stores, or the one sign-in the harness CLI keeps itself.
 */
export type ProviderConnectionFlow = "browser_or_api_key" | "api_key" | "cli";

export interface ProviderAccount {
  id: string;
  providerId: string;
  label: string;
  authMethod: ProviderAccountAuthMethod;
  enabled: boolean;
  autoSwitch: boolean;
  createdAt: number;
  updatedAt: number;
}

/**
 * One provider as Settings shows it: the same fields for every harness, with
 * the differences between them as data, and its accounts as a list.
 */
export interface ProviderAccountModel {
  providerId: string;
  connection: ProviderConnectionFlow;
  /** The most accounts the provider can hold, or null for any number. */
  accountLimit: number | null;
  /** Whether the provider's status adapter reports plan and usage windows. */
  reportsUsage: boolean;
  /** Whether Flock can sign an account of this provider out. */
  supportsSignOut: boolean;
  accounts: ProviderAccount[];
  defaultAccountId: string | null;
  automaticSwitching: boolean;
}

export interface ProviderAccountsSnapshot {
  providers: ProviderAccountModel[];
  accounts: ProviderAccount[];
  defaults: Record<string, string>;
  automaticSwitching: Record<string, boolean>;
}

export interface ProviderAccountLimit {
  id: string;
  label: string;
  usedPercent: number | null;
  remaining: number | null;
  resetsAt: number | null;
  windowMinutes?: number | null;
  modelId: string | null;
  /** The account's credits keep it usable once this plan window is spent. */
  coveredByCredits?: boolean;
}

/** What a reset refills, named once for every provider. */
export type ProviderAccountResetKind =
  | "full"
  | "weekly"
  | "five_hour"
  | "fable"
  | "usage";

/**
 * Where a reset credit stands. `queued` is usable but behind another credit
 * of its kind; `unavailable` has uses left and cannot be redeemed now.
 */
export type ProviderAccountResetCreditStatus =
  | "available"
  | "queued"
  | "redeeming"
  | "paused"
  | "unavailable"
  | "used"
  | "expired";

/** Why a credit with uses left cannot be redeemed now. */
export type ProviderAccountResetBlock =
  | "needs_limit"
  | "other_limit"
  | "nothing_to_return"
  | "cooldown"
  | "not_started";

export interface ProviderAccountResetCredit {
  id: string;
  resetType: ProviderAccountResetKind;
  status: ProviderAccountResetCreditStatus;
  /** Redemptions left in this credit. */
  usesLeft: number;
  blocked?: ProviderAccountResetBlock | null;
  grantedAt: number | null;
  expiresAt: number | null;
  /** The provider's own name for the credit, where the kind has none. */
  title: string | null;
  description: string | null;
}

/**
 * What the organization behind an API key spent this calendar month (UTC),
 * read with the admin key saved for the account.
 */
export interface ProviderApiSpend {
  /** In major units; null when the last read failed. */
  amount: number | null;
  /** Upper-case ISO 4217. */
  currency: string | null;
  /** Start of the month the amount covers. */
  since: number;
  error: string | null;
}

export type ProviderAccountState =
  | "ready"
  | "limited"
  | "needs_auth"
  | "unknown"
  | "error"
  | "disabled";

export interface ProviderAccountStatus {
  accountId: string;
  providerId: string;
  state: ProviderAccountState;
  subscription: string | null;
  accountLabel: string | null;
  limits: ProviderAccountLimit[];
  resetTokens: {
    /** Redemptions the account could make now, across its credits. */
    available: number;
    expiresAt: number | null;
    supported: boolean;
    credits?: ProviderAccountResetCredit[] | null;
  } | null;
  credits: ProviderCreditBalance[] | null;
  /** Plan usage is spent and the account runs on its credits. */
  onCredits?: boolean;
  lastUpdatedAt: number;
  lastAttemptAt: number;
  stale: boolean;
  error: string | null;
  usageRetryAt?: number | null;
  /**
   * The provider refused this account's request for a reason no usage reset
   * lifts (a balance, plan or key matter), in its own words; usage windows
   * may still show room. Cleared once a turn on the account is served.
   */
  refused?: string | null;
  /** The provider accepted the saved API key on the last check. */
  keyVerified?: boolean;
  /** Present while an admin key for reading spend is saved. */
  spend?: ProviderApiSpend | null;
}

export interface ProviderAccountStatuses {
  accounts: ProviderAccountStatus[];
  updatedAt: number;
}

export interface ProviderAccountAuthState {
  accountId: string;
  attemptId?: string;
  status: "running" | "authenticated" | "needs_auth" | "error";
  message: string;
}

export interface AddProviderAccount {
  providerId: string;
  label: string;
  authMethod: ProviderAccountAuthMethod;
  apiKey?: string;
}

export async function listProviderAccounts(): Promise<ProviderAccountsSnapshot> {
  return invoke("list_provider_accounts");
}

/**
 * The host's account choice for the first prompt of a new chat, made as its
 * dispatch would make it now. `wait` means every account the chat could use
 * has spent its allowance; `nextReset` is when the first one resets, when the
 * provider says. Null when Flock reads no allowance for the provider.
 */
export type NewChatAccountSelection =
  | { state: "ready"; accountId: string }
  | {
      state: "wait";
      accountId: string;
      nextReset: number | null;
      resetTokensAvailable: boolean;
    };

export function getNewChatAccountSelection(
  providerId: string,
  modelId?: string | null,
): Promise<NewChatAccountSelection | null> {
  return invoke("new_chat_account_selection", {
    providerId,
    modelId: modelId ?? null,
  });
}

export async function getProviderAccountStatuses(
  force = false,
): Promise<ProviderAccountStatuses> {
  return invoke("get_provider_account_statuses", { force });
}

export interface LocalLimitReading {
  at: number;
  end: number;
  minutes: number;
  used: number;
  fable: boolean;
}

export function getLocalLimitReadings(
  accountId: string,
): Promise<LocalLimitReading[]> {
  return invoke("get_local_limit_readings", { accountId });
}

export function addProviderAccount(
  input: AddProviderAccount,
): Promise<ProviderAccount> {
  return invoke("add_provider_account", { ...input });
}

export function updateProviderAccount(
  accountId: string,
  patch: {
    label?: string;
    apiKey?: string;
  },
): Promise<ProviderAccount> {
  return invoke("update_provider_account", { accountId, ...patch });
}

/** Saves the admin key the account reads its spend with, or forgets it (null). */
export function setProviderAccountAdminKey(
  accountId: string,
  adminKey: string | null,
): Promise<void> {
  return invoke("set_provider_account_admin_key", { accountId, adminKey });
}

export function removeProviderAccount(
  accountId: string,
): Promise<ProviderAccountsSnapshot> {
  return invoke("remove_provider_account", { accountId });
}

export function setDefaultProviderAccount(
  providerId: string,
  accountId: string,
): Promise<ProviderAccountsSnapshot> {
  return invoke("set_default_provider_account", { providerId, accountId });
}

export function setProviderAccountRouting(
  providerId: string,
  automaticSwitching: boolean,
): Promise<ProviderAccountsSnapshot> {
  return invoke("set_provider_account_routing", {
    providerId,
    automaticSwitching,
  });
}

export function authenticateProviderAccount(
  accountId: string,
  force = false,
  attemptId?: string,
): Promise<ProviderAccountAuthState> {
  return invoke("authenticate_provider_account", {
    accountId,
    force,
    attemptId,
  });
}

export function cancelProviderAccountAuthentication(
  accountId: string,
  attemptId?: string,
): Promise<void> {
  return invoke("cancel_provider_account_authentication", {
    accountId,
    attemptId,
  });
}

export function signOutProviderAccount(accountId: string): Promise<void> {
  return invoke("sign_out_provider_account", { accountId });
}

export type AccountResetOutcome =
  | "reset"
  | "alreadyRedeemed"
  | "nothingToReset"
  | "noCredit"
  /** Another reset was used a moment ago; this one was not spent. */
  | "cooldown";

export function consumeProviderAccountReset(
  accountId: string,
  idempotencyKey: string,
  creditId?: string,
): Promise<{ outcome: AccountResetOutcome }> {
  return invoke("consume_provider_account_reset", {
    accountId,
    idempotencyKey,
    ...(creditId ? { creditId } : {}),
  });
}

export function onProviderAccountsChanged(callback: () => void) {
  return listen("provider-accounts-changed", callback);
}

export function onProviderAccountStatuses(
  callback: (snapshot: ProviderAccountStatuses) => void,
) {
  return listen<ProviderAccountStatuses>("provider-account-statuses", (event) =>
    callback(event.payload),
  );
}

export function onProviderAccountAuthState(
  callback: (state: ProviderAccountAuthState) => void,
) {
  return listen<ProviderAccountAuthState>(
    "provider-account-auth-state",
    (event) => callback(event.payload),
  );
}

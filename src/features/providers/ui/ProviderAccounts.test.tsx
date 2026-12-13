import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type {
  ProviderAccount,
  ProviderAccountResetCredit,
  ProviderAccountStatus,
} from "../api/providerAccounts";

const mocks = vi.hoisted(() => ({
  reset: vi.fn(),
  switch: vi.fn(),
  refresh: vi.fn(),
  setDefault: vi.fn(),
  authenticate: vi.fn(),
  cancelAuthentication: vi.fn(),
  setRouting: vi.fn(),
  signOut: vi.fn(),
  update: vi.fn(),
  add: vi.fn(),
  setAdminKey: vi.fn(),
}));
vi.mock("../api/providerAccounts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api/providerAccounts")>()),
  consumeProviderAccountReset: mocks.reset,
}));
vi.mock("@/shared/api/acpSessionRegistry", () => ({
  setSessionAccount: mocks.switch,
}));
vi.mock("../stores/providerAccountsStore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../stores/providerAccountsStore")>()),
  startProviderAccountsMonitor: vi.fn(),
}));
import { useProviderAccountsStore } from "../stores/providerAccountsStore";
import { providerModelState, providerModels } from "@/test/providerModels";
import { useChatSessionStore } from "@/features/chat/stores/chatSessionStore";
import { useChatStore } from "@/features/chat/stores/chatStore";
import { useAccountQuotaWaitStore } from "@/features/chat/lib/accountQuotaWait";
import { ProviderAccountsPanel } from "./ProviderAccountsPanel";
import { ProviderAccountPicker } from "./ProviderAccountPicker";
import { ProviderAccountDetails } from "./ProviderAccountDetails";

const now = Date.now();
const accounts: ProviderAccount[] = ["Personal", "Work"].map((label) => ({
  id: label.toLowerCase(),
  providerId: "codex-acp",
  label,
  authMethod: "oauth",
  enabled: true,
  autoSwitch: true,
  createdAt: now,
  updatedAt: now,
}));
function status(
  accountId: string,
  resetTokens: ProviderAccountStatus["resetTokens"] = null,
): ProviderAccountStatus {
  return {
    accountId,
    providerId: "codex-acp",
    state: "ready",
    subscription: "Pro",
    accountLabel: null,
    limits: [],
    resetTokens,
    credits: null,
    lastUpdatedAt: now,
    lastAttemptAt: now,
    stale: false,
    error: null,
  };
}

describe("account plan and credit display", () => {
  it("shows a telemetry pause with a live countdown while keeping plan and quota", () => {
    const snapshot = {
      ...status("personal"),
      state: "error",
      stale: true,
      error: "Claude usage requests are paused by the provider.",
      usageRetryAt: now + 2_067_000,
      limits: [
        {
          id: "five_hour",
          label: "5 hours",
          usedPercent: 59,
          remaining: null,
          resetsAt: now + 5_000_000,
          windowMinutes: 300,
          modelId: null,
        },
      ],
    } satisfies ProviderAccountStatus;
    const { rerender } = render(
      <ProviderAccountDetails
        account={accounts[0]}
        status={snapshot}
        now={now}
      />,
    );
    expect(screen.getByText("Plan: Pro")).toBeInTheDocument();
    expect(screen.getByText("59% used")).toBeInTheDocument();
    expect(screen.getByText("Usage updates paused")).toBeInTheDocument();
    expect(screen.getByText(/Retry in 34:27/)).toBeInTheDocument();
    expect(screen.queryByText("Usage unavailable")).toBeNull();
    expect(screen.queryByText(snapshot.error)).toBeNull();
    rerender(
      <ProviderAccountDetails
        account={accounts[0]}
        status={snapshot}
        now={now + 60_000}
      />,
    );
    expect(screen.getByText(/Retry in 33:27/)).toBeInTheDocument();
    rerender(
      <ProviderAccountDetails
        account={accounts[0]}
        status={snapshot}
        now={now + 2_067_000}
      />,
    );
    expect(
      screen.getByText("Waiting for the next usage update."),
    ).toBeInTheDocument();
  });

  it.each([
    ["USD", "58", "$58.00", "$100.00"],
    ["JPY", "58", "¥58", "¥100"],
    ["KWD", "58.125", "KWD 58.125", "KWD 100.000"],
  ])("shows each %s grant with its remaining balance and expiry", (currency, balance, remaining, total) => {
    render(
      <ProviderAccountDetails
        account={accounts[0]}
        now={now}
        status={{
          ...status("personal"),
          credits: [
            {
              id: "iguana_necktie",
              label: "Cloud session credits",
              balance,
              total: "100",
              currency,
              expiresAt: now + 86_400_000,
              unlimited: false,
            },
            {
              id: "project",
              label: "Project setup credit",
              balance: "0",
              total: null,
              currency: "USD",
              expiresAt: null,
              unlimited: false,
            },
          ],
        }}
      />,
    );
    expect(
      screen.getByText(`Cloud session credits: ${remaining} of ${total} left`),
    ).toBeInTheDocument();
    expect(screen.getByText("Project setup credit: $0.00")).toBeInTheDocument();
    expect(screen.getAllByText(/^Expires/)).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /Use/ })).toBeNull();
  });

  it.each([
    ["62427.6745075000", "62,428"],
    ["0", "0"],
    [null, "Not reported"],
    ["", "Not reported"],
  ])("formats the reported credit balance %s", (balance, expected) => {
    const snapshot = {
      ...status("personal"),
      subscription: "Pro 200",
      credits: [
        {
          id: "credits",
          label: "Credits",
          balance,
          unlimited: false,
          total: null,
          currency: null,
          expiresAt: null,
        },
      ],
    };
    render(
      <ProviderAccountDetails
        account={accounts[0]}
        status={snapshot}
        now={now}
      />,
    );
    expect(screen.getByText("Plan: Pro 200")).toBeInTheDocument();
    expect(screen.getByText(`Credits: ${expected}`)).toBeInTheDocument();
    expect(snapshot.credits[0].balance).toBe(balance);
  });

  it("keeps unlimited credits distinct from a missing balance", () => {
    render(
      <ProviderAccountDetails
        account={accounts[0]}
        status={{
          ...status("personal"),
          credits: [
            {
              id: "credits",
              label: "Credits",
              balance: null,
              unlimited: true,
              total: null,
              currency: null,
              expiresAt: null,
            },
          ],
        }}
        now={now}
      />,
    );
    expect(screen.getByText("Credits: Unlimited")).toBeInTheDocument();
  });
});

/**
 * Puts `accounts` in the store the way the host lists them: the models of
 * every provider named, with each account under its provider.
 */
function setAccounts(
  providerIds: string[],
  saved: ProviderAccount[],
  defaults: Record<string, string> = {},
) {
  useProviderAccountsStore.setState(
    providerModelState(providerModels(providerIds, saved, defaults)),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  useChatStore.setState({ sessionStateById: {} });
  useAccountQuotaWaitStore.setState({ waits: {} });
  mocks.refresh.mockResolvedValue(undefined);
  useProviderAccountsStore.setState({
    ...providerModelState(
      providerModels(["codex-acp", "claude-acp", "zai-acp"], accounts, {
        "codex-acp": "personal",
      }),
    ),
    statuses: { personal: status("personal"), work: status("work") },
    loaded: true,
    refreshing: false,
    error: null,
    refresh: mocks.refresh,
    setDefault: mocks.setDefault,
    authenticate: mocks.authenticate,
    cancelAuthentication: mocks.cancelAuthentication,
    setRouting: mocks.setRouting,
    signOut: mocks.signOut,
    update: mocks.update,
    add: mocks.add,
    setAdminKey: mocks.setAdminKey,
    authStates: {},
  });
  useChatSessionStore.setState({
    sessions: [
      {
        id: "chat",
        title: "Chat",
        accountId: "personal",
        createdAt: "2026-09-28",
        updatedAt: "2026-09-28",
        messageCount: 2,
      },
    ],
  });
});
afterEach(cleanup);

describe("account surfaces", () => {
  it("connects a Z.ai Coding Plan by key without offering browser OAuth or API billing", async () => {
    mocks.add.mockResolvedValue({ id: "zai-account" });
    render(<ProviderAccountsPanel providerIds={["zai-acp"]} />);
    const group = screen.getByRole("region", { name: "Z.ai" });
    fireEvent.click(
      within(group).getByRole("button", { name: /add account/i }),
    );
    const dialog = screen.getByRole("dialog");
    // Z.ai bills by the key; the dialog says how each kind is billed
    // without assuming which one the user means.
    expect(
      within(dialog).getByText(
        /Z\.ai bills by the key: a key from the Personal Coding Plan tab spends your GLM Coding Plan, a key from the Standard tab spends your pay-as-you-go balance/,
      ),
    ).toBeInTheDocument();
    expect(
      within(dialog).queryByText(/API usage is billed separately/),
    ).not.toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText("Account name"), {
      target: { value: "My GLM plan" },
    });
    fireEvent.change(within(dialog).getByLabelText("API key"), {
      target: { value: "test-zai-key" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: /connect|add account/i }),
    );
    await waitFor(() =>
      expect(mocks.add).toHaveBeenCalledWith({
        providerId: "zai-acp",
        label: "My GLM plan",
        authMethod: "api_key",
        apiKey: "test-zai-key",
      }),
    );
    expect(mocks.authenticate).not.toHaveBeenCalled();
  });
  it("keeps one panel refresh during a usage cooldown without requiring sign-in", () => {
    useProviderAccountsStore.setState({
      statuses: {
        personal: {
          ...status("personal"),
          state: "error",
          stale: true,
          usageRetryAt: Date.now() + 120_000,
          error: "Usage requests paused",
        },
      },
    });
    render(<ProviderAccountsPanel />);
    const card = within(screen.getByRole("article", { name: "Personal" }));
    expect(card.queryByRole("button", { name: "Refresh" })).toBeNull();
    expect(screen.getAllByRole("button", { name: "Refresh" })).toHaveLength(1);
    expect(card.getByRole("button", { name: "Sign out" })).toBeEnabled();
    expect(card.queryByRole("button", { name: "Sign in" })).toBeNull();
  });

  it.each([
    "Codex",
    "Claude Code",
  ])("starts an empty %s group through subscription sign-in", async (provider) => {
    setAccounts(["codex-acp", "claude-acp"], []);
    useProviderAccountsStore.setState({ statuses: {} });
    const providerId = provider === "Codex" ? "codex-acp" : "claude-acp";
    mocks.add.mockResolvedValueOnce({ ...accounts[0], providerId });
    render(<ProviderAccountsPanel />);
    expect(screen.queryByRole("article")).not.toBeInTheDocument();
    fireEvent.click(
      within(screen.getByRole("region", { name: provider })).getByRole(
        "button",
        { name: "Add account" },
      ),
    );
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("combobox")).toHaveTextContent(
      "Subscription",
    );
    fireEvent.change(within(dialog).getByRole("textbox"), {
      target: { value: "Personal" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Add and sign in" }),
    );
    await waitFor(() =>
      expect(mocks.authenticate).toHaveBeenCalledWith("personal"),
    );
    expect(mocks.add).toHaveBeenCalledWith({
      providerId,
      label: "Personal",
      authMethod: "oauth",
    });
  });

  it("lets an unassigned chat choose an account without following the new-chat default", async () => {
    useChatSessionStore.getState().patchSession("chat", { accountId: null });
    mocks.switch.mockResolvedValueOnce({});
    render(
      <ProviderAccountPicker
        providerId="codex-acp"
        sessionId="chat"
        open
        onOpenChange={vi.fn()}
      />,
    );
    expect(
      screen.getByText(
        "Choose a connected account to continue this chat. Your conversation will be kept.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Selected" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "Use account" })[0]);
    await waitFor(() =>
      expect(mocks.switch).toHaveBeenCalledWith("chat", "personal"),
    );
    expect(mocks.setDefault).not.toHaveBeenCalled();
  });
  it("controls each provider group with one switch and keeps account cards switch-free", async () => {
    mocks.setRouting.mockImplementation(async (providerId, enabled) => {
      useProviderAccountsStore.setState((state) => ({
        automaticSwitching: {
          ...state.automaticSwitching,
          [providerId]: enabled,
        },
        providersById: {
          ...state.providersById,
          [providerId]: {
            ...state.providersById[providerId],
            automaticSwitching: enabled,
          },
        },
      }));
    });
    render(<ProviderAccountsPanel />);
    expect(screen.getAllByRole("switch")).toHaveLength(3);
    for (const card of screen.getAllByRole("article")) {
      expect(within(card).queryByRole("switch")).not.toBeInTheDocument();
    }
    const codex = screen.getByRole("switch", {
      name: "Auto-switch Codex accounts",
    });
    const claude = screen.getByRole("switch", {
      name: "Auto-switch Claude Code accounts",
    });
    fireEvent.click(codex);
    await waitFor(() => expect(codex).toBeChecked());
    expect(claude).not.toBeChecked();
    expect(mocks.setRouting).toHaveBeenLastCalledWith("codex-acp", true);
    await waitFor(() => expect(codex).toBeEnabled());
    fireEvent.click(claude);
    await waitFor(() => expect(claude).toBeChecked());
    expect(mocks.setRouting).toHaveBeenLastCalledWith("claude-acp", true);
    fireEvent.click(codex);
    await waitFor(() => expect(codex).not.toBeChecked());
    expect(claude).toBeChecked();
    expect(mocks.setRouting).toHaveBeenLastCalledWith("codex-acp", false);
  });

  it("keeps the provider switch unchanged when saving fails", async () => {
    mocks.setRouting.mockRejectedValueOnce(new Error("Cannot save routing"));
    render(<ProviderAccountsPanel />);
    const codex = screen.getByRole("switch", {
      name: "Auto-switch Codex accounts",
    });
    fireEvent.click(codex);
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Cannot save routing",
      ),
    );
    expect(codex).not.toBeChecked();
    expect(codex).toBeEnabled();
  });

  it("refreshes telemetry errors without forcing browser sign-in", () => {
    useProviderAccountsStore.setState({
      statuses: {
        personal: { ...status("personal"), state: "error", error: "Offline" },
      },
    });
    render(<ProviderAccountsPanel />);
    const card = screen.getByRole("article", { name: "Personal" });
    expect(
      within(card).queryByRole("button", { name: "Sign in" }),
    ).not.toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: "Refresh" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(mocks.refresh).toHaveBeenCalledWith(true);
    expect(mocks.authenticate).not.toHaveBeenCalled();
  });

  it("checks saved credentials on sign-in without edit or remove controls", () => {
    useProviderAccountsStore.setState({
      statuses: { personal: { ...status("personal"), state: "needs_auth" } },
    });
    render(<ProviderAccountsPanel />);
    const card = screen.getByRole("article", { name: "Personal" });
    fireEvent.click(within(card).getByRole("button", { name: "Sign in" }));
    expect(mocks.authenticate).toHaveBeenCalledWith("personal");
    expect(
      screen.queryByRole("button", { name: "Edit" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Remove" }),
    ).not.toBeInTheDocument();
  });

  it("lets a pending sign-in be cancelled without showing credential-lock telemetry errors", async () => {
    mocks.cancelAuthentication.mockResolvedValueOnce(undefined);
    useProviderAccountsStore.setState({
      authStates: {
        work: { accountId: "work", status: "running", message: "" },
      },
      statuses: {
        work: {
          ...status("work"),
          state: "error",
          stale: true,
          error: "Account authorization is being changed",
        },
      },
    });
    const { rerender } = render(<ProviderAccountsPanel />);
    const card = screen.getByRole("article", { name: "Work" });
    expect(within(card).queryByRole("alert")).toBeNull();
    expect(card).not.toHaveTextContent("Usage unavailable");
    expect(card).not.toHaveTextContent("Reset tokens");
    expect(within(card).queryByRole("button", { name: "Refresh" })).toBeNull();
    expect(
      within(card).queryByRole("button", { name: "Set default" }),
    ).toBeNull();
    fireEvent.click(
      within(card).getByRole("button", { name: "Cancel sign-in" }),
    );
    await waitFor(() =>
      expect(mocks.cancelAuthentication).toHaveBeenCalledWith("work"),
    );
    useProviderAccountsStore.setState({
      authStates: {
        work: {
          accountId: "work",
          status: "needs_auth",
          message: "Sign-in cancelled. You can start again.",
        },
      },
    });
    rerender(<ProviderAccountsPanel />);
    fireEvent.click(within(card).getByRole("button", { name: "Sign in" }));
    expect(mocks.authenticate).toHaveBeenCalledWith("work");
    expect(mocks.signOut).not.toHaveBeenCalled();
  });

  it("allows retry after sign-in fails before fresh telemetry arrives", () => {
    useProviderAccountsStore.setState({
      authStates: {
        work: {
          accountId: "work",
          status: "error",
          message: "Cannot start sign-in",
        },
      },
      statuses: { work: { ...status("work"), state: "error", stale: true } },
    });
    render(<ProviderAccountsPanel />);
    const card = screen.getByRole("article", { name: "Work" });
    expect(within(card).getByRole("button", { name: "Sign in" })).toBeEnabled();
    expect(within(card).queryByRole("button", { name: "Sign out" })).toBeNull();
  });

  it("signs out only the selected profile and preserves its chat", async () => {
    mocks.signOut.mockResolvedValueOnce(undefined);
    render(<ProviderAccountsPanel />);
    const card = screen.getByRole("article", { name: "Personal" });
    fireEvent.click(within(card).getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(mocks.signOut).toHaveBeenCalledWith("personal"));
    expect(mocks.signOut).toHaveBeenCalledTimes(1);
    expect(useChatSessionStore.getState().getSession("chat")?.accountId).toBe(
      "personal",
    );
    expect(within(card).queryByText("Default")).toBeNull();
    expect(
      within(card).queryByRole("button", { name: "Set default" }),
    ).toBeNull();
  });

  it("keeps a failed sign-out visible and allows retry", async () => {
    mocks.signOut.mockRejectedValueOnce(new Error("Account is running a turn"));
    render(<ProviderAccountsPanel />);
    const card = screen.getByRole("article", { name: "Work" });
    fireEvent.click(within(card).getByRole("button", { name: "Sign out" }));
    await waitFor(() =>
      expect(within(card).getByRole("alert")).toHaveTextContent(
        "Account is running a turn",
      ),
    );
    expect(
      within(card).getByRole("button", { name: "Sign out" }),
    ).toBeEnabled();
  });

  it("offers the same subscription sign-in for every signed-out account", () => {
    setAccounts(["codex-acp"], [accounts[0]]);
    useProviderAccountsStore.setState({
      statuses: { personal: { ...status("personal"), state: "needs_auth" } },
    });
    render(<ProviderAccountsPanel />);
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(mocks.authenticate).toHaveBeenCalledWith("personal");
    expect(
      screen.queryByRole("button", { name: "Sign out" }),
    ).not.toBeInTheDocument();
  });

  it("uses fresh account status after completing browser sign-in", () => {
    useProviderAccountsStore.setState({
      authStates: {
        personal: { accountId: "personal", status: "needs_auth", message: "" },
      },
    });
    render(<ProviderAccountsPanel />);
    const card = screen.getByRole("article", { name: "Personal" });
    expect(
      within(card).getByRole("button", { name: "Sign out" }),
    ).toBeInTheDocument();
    expect(
      within(card).queryByRole("button", { name: "Sign in" }),
    ).not.toBeInTheDocument();
  });

  it("shows a reported identity once and signs an API profile back in with a new key", async () => {
    setAccounts(
      ["codex-acp"],
      [{ ...accounts[0], label: "person@example.test", authMethod: "api_key" }],
    );
    useProviderAccountsStore.setState({
      statuses: {
        personal: {
          ...status("personal"),
          accountLabel: "person@example.test",
          state: "needs_auth",
        },
      },
    });
    mocks.update.mockResolvedValueOnce(undefined);
    render(<ProviderAccountsPanel />);
    expect(screen.getAllByText("person@example.test")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    const dialog = screen.getByRole("dialog", { name: "Sign in to Codex" });
    const submit = within(dialog).getByRole("button", { name: "Sign in" });
    expect(submit).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText("API key"), {
      target: { value: "test-key" },
    });
    fireEvent.click(submit);
    await waitFor(() =>
      expect(mocks.update).toHaveBeenCalledWith("personal", {
        apiKey: "test-key",
      }),
    );
  });

  it("shows a checked API key, reads spend with a separate admin key and says why a key was turned away", async () => {
    setAccounts(["codex-acp"], [{ ...accounts[0], authMethod: "api_key" }]);
    const api = {
      ...status("personal"),
      subscription: "API",
      keyVerified: true,
    };
    useProviderAccountsStore.setState({ statuses: { personal: api } });
    mocks.setAdminKey.mockResolvedValue(undefined);
    render(<ProviderAccountsPanel />);
    expect(screen.getByText("Plan: API")).toBeInTheDocument();
    expect(screen.queryByText("Billed per use, no plan limits")).toBeNull();
    expect(screen.queryByText("Usage limits not reported")).toBeNull();
    expect(screen.queryByText("API key accepted")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Track spend" }));
    const dialog = screen.getByRole("dialog", { name: "Track OpenAI spend" });
    fireEvent.change(within(dialog).getByLabelText("Admin key"), {
      target: { value: " admin-key " },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(mocks.setAdminKey).toHaveBeenCalledWith("personal", "admin-key"),
    );
    const spend = { amount: 12.345, currency: "USD", since: now, error: null };
    act(() =>
      useProviderAccountsStore.setState({
        statuses: { personal: { ...api, spend } },
      }),
    );
    expect(
      screen.getByText("Organization spend this month: $12.35"),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Stop tracking spend" }),
    );
    await waitFor(() =>
      expect(mocks.setAdminKey).toHaveBeenCalledWith("personal", null),
    );
    act(() =>
      useProviderAccountsStore.setState({
        statuses: {
          personal: {
            ...api,
            refused: "You exceeded your current quota",
          },
        },
      }),
    );
    expect(screen.getByText("Requests refused")).toBeInTheDocument();
    expect(
      screen.getByText("You exceeded your current quota"),
    ).toBeInTheDocument();
    act(() =>
      useProviderAccountsStore.setState({
        statuses: {
          personal: {
            ...api,
            keyVerified: false,
            state: "needs_auth",
            error: "OpenAI rejected the saved API key; enter a new one",
          },
        },
      }),
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "OpenAI rejected the saved API key",
    );
    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Track spend" }),
    ).not.toBeInTheDocument();
  });

  it("names the planned account while keeping the current chat account unchanged", () => {
    useAccountQuotaWaitStore.setState({
      waits: {
        chat: {
          accountId: "work",
          startedAt: now,
          retryAt: now + 60_000,
          message: "Waiting",
          reason: "quota",
          resetAt: null,
          resetTokensAvailable: false,
        },
      },
    });
    render(
      <ProviderAccountPicker
        providerId="codex-acp"
        sessionId="chat"
        open
        onOpenChange={vi.fn()}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent("Checking Work again");
    expect(useChatSessionStore.getState().getSession("chat")?.accountId).toBe(
      "personal",
    );
  });

  it("does not switch while the active turn waits for tool approval", () => {
    useChatStore.getState().setChatState("chat", "waiting");
    render(
      <ProviderAccountPicker
        providerId="codex-acp"
        sessionId="chat"
        open
        onOpenChange={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "Use account" })).toBeDisabled();
  });
  it("shows every account with unknown limits and does not invent reset actions", () => {
    render(<ProviderAccountsPanel />);
    expect(
      screen.getByRole("article", { name: "Personal" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("article", { name: "Work" })).toBeInTheDocument();
    expect(
      screen.queryByText("Reset tokens: Not reported"),
    ).not.toBeInTheDocument();
    const checkedAt = screen.getByText(/^Last checked/);
    expect(checkedAt).toHaveAttribute("datetime", new Date(now).toISOString());
    expect(screen.queryByText(/^Updated /)).toBeNull();
    expect(
      within(screen.getByRole("article", { name: "Personal" })).queryByText(
        /^Last checked/,
      ),
    ).toBeNull();
    expect(checkedAt.parentElement).toContainElement(
      screen.getByRole("button", { name: "Refresh" }),
    );
    expect(screen.queryByRole("button", { name: /^Use / })).toBeNull();
    expect(screen.queryByText("Reset tokens")).toBeNull();
  });

  /** A reset credit as the host lists it, in the words every provider shares. */
  function resetCredit(
    id: string,
    patch: Partial<ProviderAccountResetCredit> = {},
  ): ProviderAccountResetCredit {
    return {
      id,
      resetType: "full",
      status: "available",
      usesLeft: 1,
      grantedAt: null,
      expiresAt: null,
      title: null,
      description: null,
      ...patch,
    };
  }

  function setResetCredits(credits: ProviderAccountResetCredit[]) {
    useProviderAccountsStore.setState({
      statuses: {
        personal: status("personal", {
          available: credits.length,
          supported: true,
          expiresAt: null,
          credits,
        }),
      },
    });
  }

  function resetRows() {
    return within(
      screen.getByRole("list", { name: "Reset tokens" }),
    ).getAllByRole("listitem");
  }

  it("only sends a reset after confirmation and keeps one idempotency key on uncertain retry", async () => {
    useProviderAccountsStore.setState({
      statuses: {
        personal: status("personal", {
          available: 3,
          supported: true,
          expiresAt: null,
        }),
      },
    });
    mocks.reset
      .mockRejectedValueOnce(new Error("Connection lost"))
      .mockResolvedValueOnce({ outcome: "alreadyRedeemed" });
    render(<ProviderAccountsPanel />);
    // A count without its credits is the same kind of row as a listed reset.
    const [row] = resetRows();
    expect(row).toHaveTextContent(/^Usage reset×3Use$/);
    fireEvent.click(
      within(row).getByRole("button", { name: "Use Usage reset" }),
    );
    expect(mocks.reset).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog", { name: "Use one reset token?" });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Use one token" }),
    );
    await waitFor(() =>
      expect(within(dialog).getByRole("alert")).toHaveTextContent(
        "Connection lost",
      ),
    );
    // The open confirmation is the one place the failure is shown.
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Use one token" }),
    );
    await waitFor(() => expect(mocks.reset).toHaveBeenCalledTimes(2));
    expect(mocks.reset.mock.calls[0]).toEqual(mocks.reset.mock.calls[1]);
    // The provider picks the credit behind a count; none is named.
    expect(mocks.reset.mock.calls[0]).toEqual([
      "personal",
      expect.any(String),
      undefined,
    ]);
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledWith(true));
  });

  it("repeats an unconfirmed reset with its key after the confirmation was closed", async () => {
    setResetCredits([resetCredit("grant", { usesLeft: 2 })]);
    mocks.reset
      .mockRejectedValueOnce(new Error("Connection lost"))
      .mockResolvedValueOnce({ outcome: "cooldown" })
      .mockResolvedValueOnce({ outcome: "reset" })
      .mockResolvedValueOnce({ outcome: "cooldown" });
    render(<ProviderAccountsPanel />);
    const confirm = async () => {
      fireEvent.click(screen.getByRole("button", { name: "Use Full reset" }));
      const dialog = screen.getByRole("dialog", {
        name: "Use one reset token?",
      });
      const calls = mocks.reset.mock.calls.length;
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Use one token" }),
      );
      await waitFor(() => expect(mocks.reset).toHaveBeenCalledTimes(calls + 1));
      return dialog;
    };
    const first = await confirm();
    await waitFor(() =>
      expect(within(first).getByRole("alert")).toBeInTheDocument(),
    );
    expect(first).toHaveTextContent("Repeats your earlier unconfirmed try.");
    fireEvent.click(within(first).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // Trying the same reset again repeats the first try: with two uses
    // left, a new operation could spend a second one.
    await confirm();
    expect(mocks.reset.mock.calls[1]).toEqual(mocks.reset.mock.calls[0]);
    // A cooldown answering the repeated try may be that first try at work,
    // so its key is kept for the next one.
    expect(
      await screen.findByText(/Your earlier try may still be going through/),
    ).toBeInTheDocument();
    await confirm();
    expect(mocks.reset.mock.calls[2]).toEqual(mocks.reset.mock.calls[0]);
    expect(await screen.findByText("Limit reset.")).toBeInTheDocument();
    // Once the provider has answered, the next use is a new operation, and a
    // cooldown on it spent nothing.
    await confirm();
    expect(mocks.reset.mock.calls[3][1]).not.toBe(mocks.reset.mock.calls[0][1]);
    expect(
      await screen.findByText(/so this one was not used/),
    ).toBeInTheDocument();
  });

  it.each([
    false,
    true,
  ])("confirms the same Claude account, grant and retry operation with stale telemetry=%s", async (stale) => {
    const credit = resetCredit("launch-grant", {
      grantedAt: now - 1000,
      expiresAt: now + 86400000,
      description: "Launch allowance",
    });
    const claudeStatus: ProviderAccountStatus = {
      ...status("personal", {
        available: 1,
        supported: true,
        expiresAt: credit.expiresAt,
        credits: [credit],
      }),
      providerId: "claude-acp",
      accountLabel: "claude@example.test",
      state: stale ? "error" : "ready",
      stale,
      error: stale ? "Claude usage is temporarily rate limited" : null,
    };
    setAccounts(["claude-acp"], [{ ...accounts[0], providerId: "claude-acp" }]);
    useProviderAccountsStore.setState({ statuses: { personal: claudeStatus } });
    mocks.reset
      .mockRejectedValueOnce(new Error("Connection lost"))
      .mockResolvedValueOnce({ outcome: "alreadyRedeemed" });
    render(<ProviderAccountsPanel />);
    expect(screen.getAllByText(/Expires/)).toHaveLength(1);
    expect(screen.queryByText("Available")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Use Full reset" }),
    ).toBeEnabled();
    expect(
      screen.getByRole("button", { name: "Use Full reset" }),
    ).toHaveTextContent(/^Use$/);
    expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Use Full reset" }));
    expect(mocks.reset).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog", { name: "Use one reset token?" });
    expect(dialog).toHaveTextContent("claude@example.test");
    expect(dialog).toHaveTextContent("Claude Code");
    // The confirmation says which reset it spends.
    expect(dialog).toHaveTextContent("Full reset");
    expect(within(dialog).queryByRole("button", { name: "Close" })).toBeNull();
    expect(dialog).not.toHaveTextContent("Automatic switching");
    expect(dialog).toHaveTextContent("Expires");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Use one token" }),
    );
    await waitFor(() =>
      expect(within(dialog).getByRole("alert")).toHaveTextContent(
        "Connection lost",
      ),
    );
    // A background refresh must not silently retarget a confirmed operation.
    useProviderAccountsStore.setState({
      statuses: {
        personal: {
          ...claudeStatus,
          resetTokens: {
            available: 1,
            supported: true,
            expiresAt: null,
            credits: [{ ...credit, id: "another-grant" }],
          },
        },
      },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Use one token" }),
    );
    await waitFor(() => expect(mocks.reset).toHaveBeenCalledTimes(2));
    expect(mocks.reset.mock.calls[0]).toEqual([
      "personal",
      expect.any(String),
      "launch-grant",
    ]);
    expect(mocks.reset.mock.calls[1]).toEqual(mocks.reset.mock.calls[0]);
  });

  it.each([
    ["paused", null, "Paused"],
    ["queued", null, "Unavailable"],
    ["redeeming", null, "In progress"],
    ["unavailable", null, "Unavailable"],
    ["unavailable", "needs_limit", "Usable at a limit it refills"],
    ["unavailable", "other_limit", "Does not refill the reached limit"],
    ["unavailable", "nothing_to_return", "No Fable usage to return"],
    ["unavailable", "cooldown", "Try again in a minute"],
    ["unavailable", "not_started", "Not active yet"],
  ] as const)("lists a reset that cannot be used now without offering it (%s, %s)", (creditState, blocked, shown) => {
    setResetCredits([resetCredit("grant", { status: creditState, blocked })]);
    render(<ProviderAccountsPanel />);
    const [row] = resetRows();
    expect(row).toHaveTextContent(`Full reset${shown}`);
    expect(screen.queryByRole("button", { name: /^Use / })).toBeNull();
    expect(mocks.reset).not.toHaveBeenCalled();
  });

  it.each([
    "expired",
    "used",
  ] as const)("does not list a reset that is gone (%s)", (creditState) => {
    setResetCredits([
      resetCredit("grant", {
        status: creditState,
        usesLeft: creditState === "used" ? 0 : 1,
        expiresAt: now + 86_400_000,
      }),
    ]);
    render(<ProviderAccountsPanel />);
    const card = screen.getByRole("article", { name: "Personal" });
    expect(card).not.toHaveTextContent("Reset tokens");
    expect(card).not.toHaveTextContent("Full reset");
    expect(card).not.toHaveTextContent("Expires");
    expect(screen.queryByRole("button", { name: /^Use / })).toBeNull();
  });

  it("opening and cancelling a reset confirmation never consumes a token", async () => {
    setResetCredits([resetCredit("grant")]);
    render(<ProviderAccountsPanel />);
    fireEvent.click(screen.getByRole("button", { name: "Use Full reset" }));
    const dialog = screen.getByRole("dialog", { name: "Use one reset token?" });
    expect(mocks.reset).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(mocks.reset).not.toHaveBeenCalled();
  });

  it("offers a weekly and a Fable reset side by side, one row for each kind", async () => {
    // An account at its weekly limit: one weekly reset left of two, and two
    // Fable resets, the second waiting behind the first.
    setResetCredits([
      resetCredit("weekly-grant", {
        resetType: "weekly",
        expiresAt: now + 30 * 86_400_000,
      }),
      resetCredit("weekly-spent", {
        resetType: "weekly",
        status: "used",
        usesLeft: 0,
        expiresAt: now + 35 * 86_400_000,
      }),
      resetCredit("fable-grant", {
        resetType: "fable",
        expiresAt: now + 90 * 86_400_000,
      }),
      resetCredit("fable-second", {
        resetType: "fable",
        status: "queued",
        expiresAt: now + 90 * 86_400_000,
      }),
    ]);
    render(<ProviderAccountsPanel />);
    const rows = resetRows();
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent(/^Weekly resetExpires .+Use$/);
    expect(rows[1]).toHaveTextContent(
      /^Fable reset×2Returns Fable usage to the weekly limitExpires .+Use$/,
    );
    // No untranslated key, state word or spent reset is left in the rows.
    for (const row of rows) {
      expect(row).not.toHaveTextContent("accounts.");
      expect(row).not.toHaveTextContent(/Used|Waiting|Available/);
      expect(within(row).getAllByText(/^Expires/)).toHaveLength(1);
    }
    expect(
      screen.getByRole("button", { name: "Use Weekly reset" }),
    ).toBeEnabled();
    // With two kinds on one account, the confirmation names the chosen one.
    fireEvent.click(screen.getByRole("button", { name: "Use Fable reset" }));
    const dialog = screen.getByRole("dialog", { name: "Use one reset token?" });
    expect(dialog).toHaveTextContent("Fable reset");
    expect(dialog).toHaveTextContent("Returns Fable usage to the weekly limit");
    expect(dialog).not.toHaveTextContent("Weekly reset");
    expect(mocks.reset).not.toHaveBeenCalled();
    mocks.reset.mockResolvedValueOnce({ outcome: "reset" });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Use one token" }),
    );
    await waitFor(() =>
      expect(mocks.reset).toHaveBeenCalledWith(
        "personal",
        expect.any(String),
        "fable-grant",
      ),
    );
  });

  it("names every kind of reset in words, with a provider's own name where Flock has none", () => {
    setResetCredits([
      resetCredit("full"),
      resetCredit("session", { resetType: "five_hour" }),
      resetCredit("weekly", { resetType: "weekly" }),
      resetCredit("usage", {
        resetType: "usage",
        title: "Usage limit reset",
        description: "Earned in October",
      }),
    ]);
    render(<ProviderAccountsPanel />);
    expect(resetRows().map((row) => row.textContent)).toEqual([
      "5-hour resetUse",
      "Weekly resetUse",
      "Full resetUse",
      "Usage limit resetUse",
    ]);
    expect(screen.getByText("Usage limit reset")).toHaveAttribute(
      "title",
      "Earned in October",
    );
    expect(
      screen.getByRole("button", { name: "Use Usage limit reset" }),
    ).toBeEnabled();
  });

  it("lists reset tokens without a way to spend them outside the account's own card", () => {
    setResetCredits([resetCredit("grant")]);
    render(
      <ProviderAccountDetails
        account={accounts[0]}
        status={useProviderAccountsStore.getState().statuses.personal}
        now={now}
      />,
    );
    expect(resetRows()[0]).toHaveTextContent(/^Full reset$/);
    expect(screen.queryByRole("button", { name: /Use/ })).toBeNull();
  });

  it("switches only the selected chat after the backend succeeds", async () => {
    mocks.switch.mockResolvedValue({});
    render(
      <ProviderAccountPicker
        providerId="codex-acp"
        sessionId="chat"
        open
        onOpenChange={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Use account" }));
    await waitFor(() =>
      expect(useChatSessionStore.getState().getSession("chat")?.accountId).toBe(
        "work",
      ),
    );
    expect(mocks.switch).toHaveBeenCalledWith("chat", "work");
    expect(mocks.setDefault).not.toHaveBeenCalled();
  });

  it("keeps the previous selection and displays a failed switch", async () => {
    mocks.switch.mockRejectedValue(
      new Error("Model unavailable on this account"),
    );
    render(
      <ProviderAccountPicker
        providerId="codex-acp"
        sessionId="chat"
        open
        onOpenChange={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Use account" }));
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("Model unavailable"),
    );
    expect(useChatSessionStore.getState().getSession("chat")?.accountId).toBe(
      "personal",
    );
  });

  it("renders every connection flow as the same card: header, switch, add, rows", () => {
    const providerIds = [
      "claude-acp",
      "codex-acp",
      "grok-acp",
      "kimi-acp",
      "zai-acp",
      "copilot-acp",
      "amp-acp",
    ];
    const zai: ProviderAccount = {
      ...accounts[0],
      id: "glm",
      providerId: "zai-acp",
      label: "GLM plan",
      authMethod: "api_key",
    };
    setAccounts(providerIds, [...accounts, zai], { "codex-acp": "personal" });
    useProviderAccountsStore.setState({
      statuses: {
        personal: status("personal"),
        work: status("work"),
        glm: {
          ...status("glm"),
          providerId: "zai-acp",
          accountLabel: "person@example.test",
          subscription: "Lite",
          limits: [
            {
              id: "zai:TOKENS_LIMIT:0",
              label: "5-hour",
              usedPercent: 0,
              remaining: null,
              resetsAt: now + 3_600_000,
              windowMinutes: 300,
              modelId: null,
            },
          ],
        },
        "cli-login-grok-acp": {
          ...status("cli-login-grok-acp"),
          providerId: "grok-acp",
          accountLabel: "person@example.test",
          subscription: null,
          limits: [
            {
              id: "grok:weekly",
              label: "Weekly",
              usedPercent: 57,
              remaining: null,
              resetsAt: now + 4 * 86_400_000,
              windowMinutes: 10_080,
              modelId: null,
            },
          ],
        },
        "cli-login-kimi-acp": {
          ...status("cli-login-kimi-acp"),
          providerId: "kimi-acp",
          state: "needs_auth",
          error: "Kimi Code sign-in could not be renewed. Sign in again.",
        },
        "cli-login-amp-acp": {
          ...status("cli-login-amp-acp"),
          providerId: "amp-acp",
          state: "unknown",
          subscription: null,
        },
      },
    });
    render(
      <ProviderAccountsPanel
        providerIds={providerIds}
        readiness={
          new Map([
            ["amp-acp", "ready"],
            ["copilot-acp", "not_ready"],
          ])
        }
      />,
    );
    const groups = screen.getAllByRole("region", { name: /./ });
    // The panel itself and one card per provider, in the order given.
    expect(groups.map((group) => group.getAttribute("aria-label"))).toEqual([
      "Accounts and limits",
      "Claude Code",
      "Codex",
      "Grok",
      "Kimi Code",
      "Z.ai",
      "Copilot",
      "Amp",
    ]);
    const card = (name: string) => within(screen.getByRole("region", { name }));
    // Every card has the same controls.
    for (const name of [
      "Claude Code",
      "Codex",
      "Grok",
      "Kimi Code",
      "Z.ai",
      "Copilot",
      "Amp",
    ]) {
      expect(card(name).getByRole("switch")).toBeInTheDocument();
      expect(
        card(name).getByRole("button", { name: "Add account" }),
      ).toBeInTheDocument();
    }
    // Stored providers: rows per saved account; the toggle and Add work.
    expect(card("Codex").getAllByRole("article")).toHaveLength(2);
    expect(card("Codex").getByRole("switch")).toBeEnabled();
    expect(
      card("Codex").getByRole("button", { name: "Add account" }),
    ).toBeEnabled();
    expect(card("Claude Code").queryAllByRole("article")).toHaveLength(0);
    expect(
      card("Claude Code").getByText("No saved accounts for this provider."),
    ).toBeInTheDocument();
    const glmRow = within(card("Z.ai").getByRole("article"));
    expect(glmRow.getByText("person@example.test")).toBeInTheDocument();
    expect(glmRow.getByText("API key")).toBeInTheDocument();
    expect(glmRow.queryByText("Default")).toBeNull();
    expect(glmRow.getByText("Plan: Lite")).toBeInTheDocument();
    expect(glmRow.getByText("5 hours")).toBeInTheDocument();
    expect(glmRow.getByRole("button", { name: "Sign out" })).toBeEnabled();
    // A CLI provider: one row for its sign-in, the toggle and Add disabled
    // because it holds one sign-in; the reason waits in the toggle's tooltip.
    const grokRow = within(card("Grok").getByRole("article"));
    expect(grokRow.getByText("person@example.test")).toBeInTheDocument();
    expect(grokRow.queryByText("Default")).toBeNull();
    expect(grokRow.getByText("Subscription")).toBeInTheDocument();
    expect(grokRow.getByText("Plan: Not reported")).toBeInTheDocument();
    expect(grokRow.getByText("Weekly")).toBeInTheDocument();
    expect(grokRow.getByText("57% used")).toBeInTheDocument();
    expect(grokRow.getByText(/^Resets in/)).toBeInTheDocument();
    expect(grokRow.getByRole("button", { name: "Sign out" })).toBeEnabled();
    expect(grokRow.queryByRole("button", { name: "Set default" })).toBeNull();
    expect(card("Grok").getByRole("switch")).toBeDisabled();
    expect(
      card("Grok").getByRole("button", { name: "Add account" }),
    ).toBeDisabled();
    expect(card("Grok").queryByText(/keeps a single sign-in/)).toBeNull();
    // A signed-out CLI sign-in offers Sign in on its row, and no usage.
    const kimiRow = within(card("Kimi Code").getByRole("article"));
    expect(kimiRow.getByRole("button", { name: "Sign in" })).toBeEnabled();
    expect(kimiRow.queryByRole("button", { name: "Sign out" })).toBeNull();
    expect(kimiRow.queryByText(/used/)).toBeNull();
    // No usage source: the harness probe decides, usage stays unreported,
    // and a harness without a sign-out flow offers none.
    const ampRow = within(card("Amp").getByRole("article"));
    expect(ampRow.getByText("Usage limits not reported")).toBeInTheDocument();
    expect(ampRow.getByText("Plan: Not reported")).toBeInTheDocument();
    expect(ampRow.queryByText("Status unknown")).toBeNull();
    expect(ampRow.queryByRole("button", { name: "Sign out" })).toBeNull();
    expect(ampRow.queryByRole("button", { name: "Sign in" })).toBeNull();
    const copilotRow = within(card("Copilot").getByRole("article"));
    expect(copilotRow.getByRole("button", { name: "Sign in" })).toBeEnabled();
    expect(copilotRow.queryByText("Usage limits not reported")).toBeNull();
  });

  it("signs a CLI sign-in in and out through the account row without a cancel", () => {
    setAccounts(["grok-acp"], []);
    useProviderAccountsStore.setState({
      statuses: {
        "cli-login-grok-acp": {
          ...status("cli-login-grok-acp"),
          providerId: "grok-acp",
          state: "needs_auth",
        },
      },
    });
    const { rerender } = render(
      <ProviderAccountsPanel providerIds={["grok-acp"]} />,
    );
    const row = screen.getByRole("article");
    fireEvent.click(within(row).getByRole("button", { name: "Sign in" }));
    expect(mocks.authenticate).toHaveBeenCalledWith("cli-login-grok-acp");
    expect(screen.queryByRole("dialog")).toBeNull();
    useProviderAccountsStore.setState({
      authStates: {
        "cli-login-grok-acp": {
          accountId: "cli-login-grok-acp",
          status: "running",
          message: "",
        },
      },
    });
    rerender(<ProviderAccountsPanel providerIds={["grok-acp"]} />);
    expect(screen.queryByRole("button", { name: "Cancel sign-in" })).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Complete sign-in in your browser",
    );
    useProviderAccountsStore.setState({
      authStates: {},
      statuses: {
        "cli-login-grok-acp": {
          ...status("cli-login-grok-acp"),
          providerId: "grok-acp",
        },
      },
    });
    rerender(<ProviderAccountsPanel providerIds={["grok-acp"]} />);
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(mocks.signOut).toHaveBeenCalledWith("cli-login-grok-acp");
  });

  it("orders the default account on top without a Default badge or open-chat count, puts Plan under the header, and renders reset tokens borderless after credits", () => {
    const statuses = {
      personal: {
        ...status("personal"),
        subscription: "Plus",
      },
      work: {
        ...status("work", {
          available: 1,
          supported: true,
          expiresAt: null,
          credits: [resetCredit("grant")],
        }),
        subscription: "Pro 100",
        credits: [
          {
            id: "credits",
            label: "Credits",
            balance: "0",
            total: null,
            currency: null,
            expiresAt: null,
            unlimited: false,
          },
        ],
      },
    };
    setAccounts(["codex-acp"], accounts, { "codex-acp": "work" });
    useProviderAccountsStore.setState({ statuses });
    render(<ProviderAccountsPanel providerIds={["codex-acp"]} />);

    const initialArticles = screen.getAllByRole("article");
    expect(initialArticles.map((el) => el.getAttribute("aria-label"))).toEqual([
      "Work",
      "Personal",
    ]);
    expect(screen.queryByText("Default")).toBeNull();
    expect(screen.queryByText(/Used by .* open chat/i)).toBeNull();

    const workCard = within(initialArticles[0]);
    const workHeadingBlock = workCard.getByRole("heading", { name: "Work" })
      .parentElement?.parentElement;
    expect(workHeadingBlock).toHaveTextContent("Plan: Pro 100");
    expect(workCard.getAllByText("Plan: Pro 100")).toHaveLength(1);
    expect(workCard.queryByRole("button", { name: "Set default" })).toBeNull();

    const personalCard = within(initialArticles[1]);
    expect(
      personalCard.getByRole("button", { name: "Set default" }),
    ).toBeEnabled();

    expect(workCard.queryByText("Reset tokens")).toBeNull();
    const resetList = workCard.getByRole("list", { name: "Reset tokens" });
    expect(resetList.className).not.toMatch(/border-t|divide-y/);
    const creditsText = workCard.getByText("Credits: 0");
    expect(
      creditsText.compareDocumentPosition(resetList) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    act(() => {
      setAccounts(["codex-acp"], accounts, { "codex-acp": "personal" });
      useProviderAccountsStore.setState({ statuses });
    });
    expect(
      screen.getAllByRole("article").map((el) => el.getAttribute("aria-label")),
    ).toEqual(["Personal", "Work"]);
  });

  it("keeps account status available during a turn while disabling account changes", () => {
    render(
      <ProviderAccountPicker
        providerId="codex-acp"
        sessionId="chat"
        disabled
        open
        onOpenChange={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "Use account" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Refresh" })).toBeEnabled();
  });
});

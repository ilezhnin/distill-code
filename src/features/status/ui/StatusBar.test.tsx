import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { useChatSessionStore } from "@/features/chat/stores/chatSessionStore";
import { useChatStore } from "@/features/chat/stores/chatStore";
import {
  recordSessionTokens,
  resetUsageLedgerForTests,
} from "@/features/stats/lib/usageLedger";
import type { ProviderAccountLimit } from "@/features/providers/api/providerAccounts";
import type { AgentProviderReadiness } from "@/features/providers/hooks/useAgentProviderStatus";
import { CURATED_PROVIDER_CATALOG } from "@/features/providers/curatedProviders";
import { recordReadyProviders } from "@/features/providers/lib/providerConnections";
import { useProviderAccountsStore } from "@/features/providers/stores/providerAccountsStore";
import { providerModelState, providerModels } from "@/test/providerModels";
import { useProviderCatalogStore } from "@/features/providers/stores/providerCatalogStore";
import { useAgentSetupStore } from "@/features/providers/stores/agentSetupStore";
import { requestOpenSettings } from "@/features/settings/lib/settingsEvents";
import { chartHistory, type Period } from "../lib/limitHistory";
import { LimitDay } from "./LimitDay";
import { useLimitHistory } from "../stores/limitHistoryStore";
import { useProviderRateLimitsStore } from "../stores/providerRateLimitsStore";
import { ProviderSegment } from "./ProviderSegment";
import { StatusBar } from "./StatusBar";

const readiness = vi.hoisted(() => new Map<string, AgentProviderReadiness>());
vi.mock("@/features/providers/hooks/useAgentProviderStatus", () => ({
  useAgentProviderStatus: () => ({ agentReadiness: readiness }),
}));
vi.mock("@/features/settings/lib/settingsEvents", () => ({
  requestOpenSettings: vi.fn(),
}));
vi.mock("../stores/providerRateLimitsStore", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../stores/providerRateLimitsStore")
  >()),
  startProviderRateLimitPolling: () => () => {},
}));

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  readiness.clear();
  useLimitHistory.setState(useLimitHistory.getInitialState());
  useProviderAccountsStore.setState(
    providerModelState(providerModels(["antigravity-acp", "amp-acp"], [])),
  );
  for (const provider of CURATED_PROVIDER_CATALOG) {
    readiness.set(provider.id, "not_installed");
  }
  useProviderCatalogStore.setState({ entries: CURATED_PROVIDER_CATALOG });
  useProviderRateLimitsStore.setState({
    snapshot: null,
    emptyCtaDismissed: false,
    isRefreshing: false,
  });
});

it("does not offer sign-in for a CLI installed by an abandoned setup", () => {
  // Setup installed Copilot and was closed before its sign-in; nothing was
  // ever connected, so there is no account to show or restore.
  readiness.set("copilot-acp", "not_ready");
  render(<StatusBar />);
  expect(
    screen.getByRole("button", { name: "Configure usage tracking" }),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Usage" }),
  ).not.toBeInTheDocument();
  expect(screen.queryByText("Sign in")).not.toBeInTheDocument();
});

it("shows Antigravity's connection without inventing usage for its CLI account", async () => {
  const id = "antigravity-acp";
  readiness.set(id, "ready");
  readiness.set("amp-acp", "ready");
  recordReadyProviders(new Set([id, "amp-acp"]), 1);
  useProviderRateLimitsStore.setState({
    snapshot: {
      updatedAt: 1,
      providers: [
        {
          provider: id,
          accountId: `cli-login-${id}`,
          session: null,
          weekly: null,
          updatedAt: 0,
          error: null,
          status: "ok",
          configured: true,
        },
      ],
    },
  });
  const { rerender } = render(<StatusBar />);
  expect(screen.getByTitle("Google Antigravity")).toHaveTextContent(
    "Connected",
  );
  expect(screen.queryByText(/\d+%/)).toBeNull();
  expect(screen.queryByTitle("Amp")).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Usage" }));
  expect(screen.getByText("Google Antigravity")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  readiness.set(id, "not_ready");
  // The real hook supplies a new map after a fresh doctor report.
  useProviderRateLimitsStore.setState({ snapshot: null });
  rerender(<StatusBar />);
  expect(screen.queryByText("Sign in")).toBeNull();
  expect(
    screen.getByRole("button", { name: "Configure usage tracking" }),
  ).toBeVisible();
});

it("hides signed-out providers in both the bar and the usage menu", async () => {
  recordReadyProviders(new Set(["kimi-acp", "zai-acp", "codex-acp"]), 1);
  recordReadyProviders(new Set(["codex-acp"]), 2);
  readiness.set("kimi-acp", "not_ready");
  readiness.set("zai-acp", "not_ready");
  readiness.set("codex-acp", "ready");
  render(<StatusBar />);
  expect(screen.queryByText("Sign in")).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Usage" }));
  const menu = screen.getByRole("menu");
  expect(menu).toHaveTextContent("Codex");
  expect(menu).not.toHaveTextContent("Kimi Code");
  expect(menu).not.toHaveTextContent("Z.ai");
});

it("shows the Gemini subscription windows only while Antigravity is installed and signed in", () => {
  const id = "antigravity-acp";
  const snapshot = {
    updatedAt: 1,
    providers: [
      {
        provider: id,
        accountId: `cli-login-${id}`,
        session: null,
        weekly: null,
        updatedAt: 1,
        error: null,
        status: "ok" as const,
        configured: true,
        modelWindows: (["session", "weekly"] as const).map((period) => ({
          modelId: "Gemini",
          period,
          window: {
            usedPercent: period === "session" ? 15 : 31,
            windowMinutes: period === "session" ? 300 : 10080,
            resetsAt: null,
            resetDescription: null,
          },
        })),
      },
    ],
  };
  readiness.set(id, "ready");
  useProviderRateLimitsStore.setState({ snapshot, usageMode: "verbose" });
  const { unmount } = render(<StatusBar />);
  expect(screen.getByText(/Gemini.*15%/)).toBeVisible();
  expect(screen.getByText(/Gemini.*31%/)).toBeVisible();
  unmount();
  readiness.set(id, "not_installed");
  render(<StatusBar />);
  expect(screen.queryByText(/Gemini.*%/)).toBeNull();
  expect(
    screen.getByRole("button", { name: "Configure usage tracking" }),
  ).toBeVisible();
});

it("opens provider settings from the empty bar without starting any setup", async () => {
  const start = vi.spyOn(useAgentSetupStore.getState(), "startSetup");
  render(<StatusBar />);
  await userEvent.click(
    screen.getByRole("button", { name: "Configure usage tracking" }),
  );
  expect(requestOpenSettings).toHaveBeenCalledWith("providers");
  expect(start).not.toHaveBeenCalled();
  expect(
    screen.queryByRole("button", { name: /connect all/i }),
  ).not.toBeInTheDocument();
});

it("shows a refused account as refused, not by its untouched usage windows", () => {
  // Z.ai reports its plan untouched while it refuses a key with no balance.
  const notice =
    "Z.ai refused this account's request: “Insufficient balance or no resource package. Please recharge.”";
  render(
    <ProviderSegment
      provider={{
        provider: "zai-acp",
        accountId: "invented-account",
        refused:
          "Insufficient balance or no resource package. Please recharge.",
        error: notice,
        session: {
          usedPercent: 0,
          windowMinutes: 300,
          resetsAt: null,
          resetDescription: null,
        },
        weekly: null,
        planType: "Lite",
        updatedAt: 1,
        status: "error",
        configured: true,
      }}
    />,
  );
  expect(screen.getByText("Requests refused")).toBeInTheDocument();
  expect(screen.getByTitle(notice)).toBeInTheDocument();
  expect(screen.queryByText(/0%/)).not.toBeInTheDocument();
});

it("excludes exhausted Fable from the bottom bar and compact roster while keeping it in detailed views", async () => {
  const now = Date.now();
  const resetsAt = now + (3 * 24 + 19) * 3_600_000;
  readiness.set("claude-acp", "ready");
  readiness.set("grok-acp", "ready");
  recordReadyProviders(new Set(["claude-acp", "grok-acp"]), 1);
  const snapshot = {
    updatedAt: now,
    providers: [
      {
        provider: "claude-acp",
        accountId: "claude-primary",
        planType: "Ultra",
        session: null,
        weekly: {
          usedPercent: 89,
          windowMinutes: 10_080,
          resetsAt,
          resetDescription: null,
        },
        fableWeekly: {
          usedPercent: 100,
          windowMinutes: 10_080,
          resetsAt,
          resetDescription: null,
        },
        updatedAt: now,
        error: null,
        status: "ok" as const,
        configured: true,
      },
      {
        provider: "grok-acp",
        accountId: "grok-primary",
        planType: "Grok Pro",
        session: null,
        weekly: {
          usedPercent: 100,
          windowMinutes: 10_080,
          resetsAt: now + (5 * 24 + 7) * 3_600_000,
          resetDescription: null,
        },
        updatedAt: now,
        error: null,
        status: "ok" as const,
        configured: true,
      },
    ],
  };

  useProviderRateLimitsStore.setState({ snapshot, usageMode: "compact" });
  const { unmount } = render(<StatusBar />);
  const usageButton = screen.getByRole("button", { name: "Usage" });
  expect(usageButton).toHaveTextContent("89%");
  expect(usageButton).not.toHaveTextContent(/Fable/i);

  await userEvent.click(usageButton);
  const menu = screen.getByRole("menu");
  const providerRows = within(menu)
    .getAllByRole("menuitem")
    .filter((item) => item.getAttribute("aria-haspopup") === "menu");
  // Grok (100%) sorts ahead of Claude Code (89% weekly, Fable excluded).
  expect(providerRows).toHaveLength(2);
  expect(providerRows[0]).toHaveTextContent("Grok");
  expect(providerRows[0]).toHaveTextContent("100%");
  expect(providerRows[1]).toHaveTextContent("Claude Code");
  expect(providerRows[1]).toHaveTextContent("89%");
  expect(providerRows[1]).not.toHaveTextContent("100%");

  // Detailed roster still shows both Weekly and Fable with separate labels.
  await userEvent.click(within(menu).getByRole("button", { name: "Detailed" }));
  expect(providerRows[1]).toHaveTextContent("wk");
  expect(providerRows[1]).toHaveTextContent("89%");
  expect(providerRows[1]).toHaveTextContent("Fable");
  expect(providerRows[1]).toHaveTextContent("100%");
  unmount();

  // Detailed mode in the bottom bar also excludes Fable and sizes the bar to Weekly.
  useProviderRateLimitsStore.setState({ snapshot, usageMode: "verbose" });
  const { container } = render(
    <ProviderSegment
      provider={snapshot.providers[0]}
      mode="verbose"
      now={now}
    />,
  );
  expect(container).toHaveTextContent("89%");
  expect(container).not.toHaveTextContent("100%");
  expect(container).not.toHaveTextContent(/Fable/i);
  const fill = container.querySelector("[data-usage-bar] > span");
  expect(fill).toHaveStyle({ width: "89%" });

  // A Fable-only status does not show 100% in the bottom bar either.
  const fableOnly = render(
    <ProviderSegment
      provider={{
        ...snapshot.providers[0],
        weekly: null,
      }}
      mode="compact"
      now={now}
    />,
  );
  expect(fableOnly.getByText("Connected")).toBeInTheDocument();
  expect(fableOnly.queryByText(/100%/)).toBeNull();
});

it("keeps refresh for existing providers without offering bulk setup", async () => {
  readiness.set("claude-acp", "ready");
  // A ready harness is listed once it has been connected; the bar never
  // shows a sign-in that was never completed.
  recordReadyProviders(new Set(["claude-acp"]), 1);
  const refresh = vi
    .spyOn(useProviderRateLimitsStore.getState(), "refresh")
    .mockResolvedValue();
  const start = vi.spyOn(useAgentSetupStore.getState(), "startSetup");
  render(<StatusBar />);
  expect(screen.getByRole("button", { name: "Usage" })).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: /connect all/i }),
  ).not.toBeInTheDocument();
  await userEvent.click(
    screen.getByRole("button", { name: "Refresh rate limits" }),
  );
  expect(refresh).toHaveBeenCalledOnce();
  expect(start).not.toHaveBeenCalled();
});

async function openWeeklyChart(
  providerId: string,
  now = Date.now(),
  ...limits: ProviderAccountLimit[]
) {
  readiness.set(providerId, "ready");
  recordReadyProviders(new Set([providerId]), 1);
  useProviderAccountsStore.setState({
    accounts: [
      {
        id: "primary",
        providerId,
        label: "Team",
        authMethod: "oauth",
        autoSwitch: false,
        enabled: true,
        createdAt: now,
        updatedAt: now,
      },
    ],
    defaults: { [providerId]: "primary" },
    statuses: {
      primary: {
        accountId: "primary",
        providerId,
        state: "ready",
        subscription: null,
        accountLabel: null,
        credits: null,
        resetTokens: null,
        lastUpdatedAt: now,
        lastAttemptAt: now,
        stale: false,
        error: null,
        limits: limits.length
          ? limits
          : [
              {
                id: "weekly",
                label: "Weekly",
                usedPercent: 83,
                remaining: 17,
                resetsAt: now + 86400000,
                windowMinutes: 10080,
                modelId: null,
              },
            ],
      },
    },
  });
  render(<StatusBar />);
  await userEvent.click(screen.getByRole("button", { name: "Usage" }));
  await userEvent.click(
    screen.getByRole("menuitem", { name: "Limit usage & forecast" }),
  );
  return screen.findByRole(
    "dialog",
    { name: "Limit usage & forecast" },
    { timeout: 5000 },
  );
}

it("charts Gemini's unused week as its reset moves and forecasts after first use", async () => {
  const now = Date.now();
  const minute = 60000;
  const week = 10080 * minute;
  const unused = (at: number) => ({
    id: "gemini-weekly",
    label: "Weekly",
    modelId: "Gemini",
    usedPercent: 0,
    remaining: 100,
    windowMinutes: 10080,
    resetsAt: at + week + 800,
  });
  const short = (at: number, usedPercent = 0) => ({
    ...unused(at),
    id: "gemini-session",
    label: "Session",
    windowMinutes: 300,
    usedPercent,
    remaining: 100 - usedPercent,
    resetsAt: at + 300 * minute + (usedPercent ? -minute : 800),
  });
  const first = now - 9 * minute;
  const chart = within(
    await openWeeklyChart(
      "antigravity-acp",
      first,
      short(first),
      unused(first),
    ),
  );
  const { primary } = useProviderAccountsStore.getState().statuses;
  const update = (at: number, limit: ProviderAccountLimit) =>
    act(() =>
      useProviderAccountsStore.setState({
        statuses: {
          primary: {
            ...primary,
            lastAttemptAt: at,
            lastUpdatedAt: at,
            limits: [short(at), limit],
          },
        },
      }),
    );
  const expectUnusedWeek = () => {
    expect(chart.getByRole("radio", { name: "Week" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(chart.getByRole("status")).toHaveTextContent(
      "Forecast after first use",
    );
    expect(chart.getByText("0% used now")).toBeVisible();
    expect(chart.getByText("Now")).toBeVisible();
    expect(chart.queryByText("No readings in this range")).toBeNull();
    expect(chart.queryByText("Waiting for reset time")).toBeNull();
    expect(chart.queryByText("Forecast")).toBeNull();
  };
  expectUnusedWeek();
  act(() =>
    useProviderAccountsStore.setState({
      statuses: {
        primary: { ...primary, limits: [short(first, 100), unused(first)] },
      },
    }),
  );
  expect(chart.getByRole("status")).toHaveTextContent("Limit reached");
  update(first, unused(first));
  await userEvent.click(chart.getByRole("radio", { name: "Day" }));
  expect(chart.queryByText("Two readings today needed")).toBeNull();
  await userEvent.click(chart.getByRole("radio", { name: "Week" }));
  const second = now - 5 * minute;
  update(second, unused(second));
  expectUnusedWeek();

  update(now, {
    ...unused(now),
    resetsAt: now + week - 4 * minute,
    usedPercent: 1,
    remaining: 99,
  });
  expect(chart.getByText("Cycle average")).toBeVisible();
  expect(chart.getByText("Forecast")).toBeVisible();
  expect(chart.getByRole("status")).toHaveTextContent("Runs out");
  await userEvent.keyboard("{Escape}");
});

it("forecasts Gemini from net usage across alternating readings", async () => {
  const now = Date.now();
  const minute = 60000;
  const end = now + 5 * 86400000;
  useLimitHistory.setState({
    history: {
      [JSON.stringify(["antigravity-acp", "primary", "model:Gemini:weekly"])]: [
        {
          minutes: 10080,
          end,
          samples: [
            [now - 60 * minute, 47],
            [now - 10 * minute, 48],
            [now - 2 * minute, 47.5],
          ],
        },
      ],
    },
  });
  const chart = within(
    await openWeeklyChart("antigravity-acp", now, {
      id: "gemini-weekly",
      label: "Weekly",
      modelId: "Gemini",
      usedPercent: 49,
      remaining: 51,
      windowMinutes: 10080,
      resetsAt: end,
    }),
  );
  expect(chart.getByText("Current pace")).toBeVisible();
  expect(chart.getByText("48%")).toBeVisible();
  expect(chart.getByText("Forecast")).toBeVisible();
  await userEvent.keyboard("{Escape}");
});

it("switches the local limit chart between day and reset week without refreshing the account", async () => {
  const refresh = vi.spyOn(useProviderAccountsStore.getState(), "refresh");
  const modal = await openWeeklyChart("claude-acp");
  expect(modal).toHaveTextContent("Weekly");
  expect(modal).toHaveTextContent("83%");
  expect(modal).toHaveTextContent("Cycle average");
  expect(modal).toHaveTextContent("13.83%");
  expect(modal).toHaveTextContent("17%");
  const chart = within(modal);
  const day = chart.getByRole("radio", { name: "Day" });
  const week = chart.getByRole("radio", { name: "Week" });
  expect(week).toHaveAttribute("aria-checked", "true");
  expect(chart.queryByText("Hourly usage")).toBeNull();
  expect(chart.getByRole("status")).toHaveTextContent("3.17% left at reset");
  expect(
    chart.getByRole("img", { name: /percentage of the selected limit used/i }),
  ).toBeVisible();

  await userEvent.click(day);
  expect(day).toHaveAttribute("aria-checked", "true");
  expect(chart.getAllByText("06:00")).toHaveLength(2);
  expect(chart.getByRole("img", { name: /hourly share/i })).toBeVisible();
  expect(chart.getByText("Two readings today needed")).toBeVisible();
  expect(chart.queryByText("Left today")).toBeNull();
  await userEvent.click(week);
  expect(week).toHaveAttribute("aria-checked", "true");
  const { primary } = useProviderAccountsStore.getState().statuses;
  const spent = {
    ...primary,
    limits: [{ ...primary.limits[0], usedPercent: 100, remaining: 0 }],
  };
  act(() =>
    useProviderAccountsStore.setState({ statuses: { primary: spent } }),
  );
  expect(chart.getByRole("status")).toHaveTextContent("Limit reached");
  expect(modal).not.toHaveTextContent("Forecast needs");
  act(() =>
    useProviderAccountsStore.setState({
      statuses: {
        primary: {
          ...spent,
          lastUpdatedAt: spent.lastUpdatedAt - 121 * 60000,
        },
      },
    }),
  );
  expect(chart.getByRole("status")).toHaveTextContent("Cached reading");
  expect(modal).not.toHaveTextContent("Limit reached");
  expect(refresh).not.toHaveBeenCalled();
  await userEvent.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("plans around the remaining weekly budget and previews other rates without changing the forecast", async () => {
  const chart = within(await openWeeklyChart("claude-acp"));
  const { primary } = useProviderAccountsStore.getState().statuses;
  const now = primary.lastUpdatedAt;
  const hour = 3600000;
  const end = now + 96 * hour;
  const weekly = {
    ...primary.limits[0],
    usedPercent: 96,
    remaining: 4,
    resetsAt: end,
  };
  act(() => {
    useLimitHistory.setState({
      history: {
        [JSON.stringify(["claude-acp", "primary", "weekly"])]: [
          {
            minutes: 10080,
            end,
            samples: [[now - 2 * hour, 95]],
          },
        ],
      },
    });
    useProviderAccountsStore.setState({
      statuses: {
        primary: {
          ...primary,
          limits: [
            {
              ...weekly,
              id: "session",
              windowMinutes: 300,
              usedPercent: 98,
              remaining: 2,
              resetsAt: now + hour,
            },
            weekly,
          ],
        },
      },
    });
  });
  const status = chart.getByRole("status");
  expect(status).toHaveTextContent("3d 16h early");
  expect(chart.getByText("12%")).toBeVisible();
  expect(chart.getByText("1%")).toBeVisible();
  expect(chart.getByTitle("Cut usage by 92%")).toBeVisible();
  await userEvent.click(chart.getByRole("button", { name: "What if?" }));
  const input = chart.getByRole("textbox", {
    name: "Percent of limit per day",
  });
  await userEvent.type(input, "0,5");
  expect(chart.getByText(/2% left at reset/)).toBeVisible();
  await userEvent.clear(input);
  await userEvent.type(input, "1");
  expect(chart.getByText(/0% left at reset/)).toBeVisible();
  await userEvent.type(input, "-");
  expect(input).toHaveAttribute("aria-invalid", "true");
  expect(status).toHaveTextContent("3d 16h early");
  act(() =>
    useProviderAccountsStore.setState({
      statuses: {
        primary: {
          ...primary,
          lastUpdatedAt: now - 121 * 60000,
          limits: [weekly],
        },
      },
    }),
  );
  expect(chart.queryByRole("textbox")).toBeNull();
  expect(chart.queryByText("Sustainable pace")).toBeNull();
  await userEvent.keyboard("{Escape}");
});

it("keeps the forecast while the provider holds back usage reads, until the last one is too old", async () => {
  const chart = within(await openWeeklyChart("claude-acp"));
  const { primary } = useProviderAccountsStore.getState().statuses;
  const read = primary.lastUpdatedAt;
  const show = (status: Partial<typeof primary>) =>
    act(() =>
      useProviderAccountsStore.setState({
        statuses: { primary: { ...primary, ...status } },
      }),
    );
  expect(chart.getByText("Forecast")).toBeVisible();
  expect(chart.getByRole("status")).toHaveTextContent("3.17% left at reset");
  expect(chart.queryByText(/^Updated/)).toBeNull();
  // A 429 answers seconds after a good read and leaves its numbers in place.
  const paused = {
    state: "error" as const,
    stale: true,
    error: "Claude usage requests are paused by the provider.",
    usageRetryAt: read + 60000,
    lastAttemptAt: read + 20000,
  };
  show(paused);
  expect(chart.getByText("Forecast")).toBeVisible();
  expect(chart.getByText("Sustainable pace")).toBeVisible();
  expect(chart.getByRole("status")).toHaveTextContent("3.17% left at reset");
  expect(chart.getByText(/^Updated/)).toBeVisible();
  // So does a spent window's own reading, which the chart has kept.
  const [weekly] = primary.limits;
  const end = weekly.resetsAt ?? 0;
  act(() =>
    useLimitHistory.setState({
      history: {
        [JSON.stringify(["claude-acp", "primary", "weekly"])]: [
          { minutes: 10080, end, samples: [[read, 100]] },
        ],
      },
    }),
  );
  show({
    ...paused,
    state: "limited",
    limits: [{ ...weekly, usedPercent: 100, remaining: 0 }],
  });
  expect(chart.getByRole("status")).toHaveTextContent("Limit reached");
  // A turn refused for its limit leaves numbers older than their time.
  show({
    state: "limited",
    error: "The provider reported an exhausted usage allowance",
    lastUpdatedAt: read + 10000,
  });
  expect(chart.getByRole("status")).toHaveTextContent("Cached reading");
  expect(chart.queryByText("Forecast")).toBeNull();
  show({ ...paused, lastUpdatedAt: read - 121 * 60000 });
  expect(chart.getByRole("status")).toHaveTextContent("Cached reading");
  expect(chart.queryByText("Forecast")).toBeNull();
  expect(chart.queryByText("Sustainable pace")).toBeNull();
  await userEvent.keyboard("{Escape}");
});

it("reports only current Codex input and output, keeping cache and earlier runs out of the total", async () => {
  const id = "active";
  const providerId = "codex-acp";
  const createdAt = new Date().toISOString();
  const session = {
    id,
    providerId,
    accountId: "primary",
    activeRunId: "first",
    type: "agent" as const,
    title: "Build",
    createdAt,
    updatedAt: createdAt,
    messageCount: 2,
  };
  useChatSessionStore.setState({
    sessions: [
      session,
      {
        ...session,
        id: "other",
        accountId: "secondary",
        title: "Other account",
      },
    ],
  });
  recordSessionTokens(
    id,
    {
      inputTokens: 20000000,
      outputTokens: 10000,
      cacheTokens: 979490000,
    },
    { providerId },
  );
  const runtime = useChatStore.getState();
  runtime.setActiveRunId(id, "first");
  runtime.updateTokenState(id, {
    turnUsage: {
      runId: "first",
      inputTokens: 135,
      outputTokens: 45,
      cacheTokens: 34005,
    },
  });
  const modal = await openWeeklyChart(providerId);
  const chart = within(modal);
  expect(modal).toHaveTextContent("1 active");
  expect(modal).not.toHaveTextContent("Other account");
  expect(modal).not.toHaveTextContent("999.5M");
  expect(
    chart.getByTitle(
      /Build .*180 input \+ output .*45 output .*34.0k cached separately/,
    ),
  ).toHaveTextContent("180");
  // The session list can still name the previous run until the host catches up.
  act(() => {
    runtime.setActiveRunId(id, null);
    runtime.setChatState(id, "thinking");
  });
  expect(
    chart.getByTitle(/Build .*Waiting for the provider/),
  ).toHaveTextContent("—");
  act(() => runtime.setActiveRunId(id, "second"));
  expect(chart.queryByText("180")).toBeNull();
  act(() =>
    runtime.updateTokenState(id, {
      turnUsage: {
        runId: "second",
        inputTokens: 21,
        outputTokens: 7,
        cacheTokens: 900,
      },
    }),
  );
  expect(
    chart.getByTitle(
      /Build .*28 input \+ output .*7 output .*900 cached separately/,
    ),
  ).toHaveTextContent("28");
  await userEvent.keyboard("{Escape}");
  useChatStore.setState({ sessionStateById: {} });
  useChatSessionStore.setState({ sessions: [] });
  resetUsageLedgerForTests();
});

it("shows the daily balance and peak from the same hourly readings", () => {
  const start = new Date(2026, 5, 10, 6).getTime();
  const hour = 3600000;
  const now = start + 3 * hour;
  const cycle: Period = {
    end: start + 96 * hour,
    minutes: 10080,
    samples: [
      [start, 60],
      [start + hour, 61],
      [start + 2 * hour, 65],
      [now, 66],
    ],
  };
  const props = {
    periods: [cycle],
    charts: chartHistory([cycle], now, null),
    now,
    cycle,
    cachedAt: null,
    detail: true,
  };
  const { rerender } = render(<LimitDay {...props} stale={false} />);
  expect(screen.getByText("Used since 06:00").parentElement).toHaveTextContent(
    /6%\s*of 10% budget/,
  );
  expect(screen.getByText("Left today").parentElement).toHaveTextContent("4%");
  expect(screen.getByText("Peak hour").parentElement).toHaveTextContent(
    "07:00–08:00",
  );
  rerender(<LimitDay {...props} stale={false} cachedAt={now} />);
  expect(screen.getByText("Left today")).toBeVisible();
  expect(screen.getByText("Updated Jun 10, 09:00")).toBeVisible();
  rerender(<LimitDay {...props} stale />);
  expect(screen.queryByText("Left today")).toBeNull();
  expect(screen.getByRole("status")).toHaveTextContent("Cached reading");
});

import { beforeEach, describe, expect, it, vi } from "vitest";

import type {
  PluginHostSnapshot,
  PluginInfo,
} from "@/features/plugins/api/plugins";

const listPlugins = vi.hoisted(() => vi.fn());
const operator = { principal: { kind: "operator" as const } };

vi.mock("@/features/plugins/api/plugins", () => ({ listPlugins }));

const { TOOL_GROUPS, dispatchCommand } = await import(
  "@/features/flockctl/commands/registry"
);

function plugin(overrides: Partial<PluginInfo> = {}): PluginInfo {
  return {
    id: "sample-plugin",
    name: "Sample Plugin",
    version: "1.2.0",
    status: "enabled",
    permissions: ["ui", "chat.send"],
    previousVersion: "1.1.0",
    contributions: {
      chatToolbarToggles: [
        { id: "main", label: "Sample switch", description: "For this chat" },
      ],
      messageActions: [
        { id: "inspect", label: "Inspect reply", roles: ["assistant"] },
      ],
      statusPills: [{ id: "busy", label: "Sample busy", icon: "bolt" }],
      settings: [
        { key: "token", label: "Access token", type: "string" },
        { key: "level", label: "Level", type: "number", default: 3 },
      ],
      commands: [],
      sidebarViews: [],
    },
    settingsValues: { token: "invented-secret", level: 5 },
    ...overrides,
  };
}

function snapshot(
  overrides: Partial<PluginHostSnapshot> = {},
): PluginHostSnapshot {
  return {
    plugins: [plugin()],
    chatEnabled: { "chat-1": ["sample-plugin"], "chat-2": ["other-plugin"] },
    statusPills: [],
    messageActionStates: [],
    historyAuthorities: {},
    ...overrides,
  };
}

beforeEach(() => {
  listPlugins.mockReset();
  listPlugins.mockResolvedValue(snapshot());
});

describe("flockctl plugin", () => {
  it("offers list and get and nothing that changes a plugin", () => {
    const group = TOOL_GROUPS.plugins;
    expect(group.cli.noun).toBe("plugin");
    expect(Object.keys(group.actions).sort()).toEqual(["get", "list"]);
    for (const command of Object.values(group.actions)) {
      expect(command.effect).toBe("read");
      expect(command.visibility).toBe("none");
      expect(command.destructive).toBe(false);
    }
  });

  it("refuses list and get without an authenticated principal before reading plugins", async () => {
    for (const args of [
      { action: "list" },
      { action: "get", plugin_id: "sample-plugin" },
    ]) {
      await expect(dispatchCommand("plugins", args, {})).rejects.toMatchObject({
        code: "unauthorized",
      });
    }
    expect(listPlugins).not.toHaveBeenCalled();
  });

  it("list reports each plugin's version and status", async () => {
    listPlugins.mockResolvedValue(
      snapshot({
        plugins: [
          plugin(),
          plugin({
            id: "other-plugin",
            name: undefined,
            status: "crashed",
            statusDetail: "exited with code 3",
          }),
        ],
      }),
    );

    await expect(
      dispatchCommand("plugins", { action: "list" }, operator),
    ).resolves.toEqual({
      plugins: [
        {
          plugin_id: "sample-plugin",
          name: "Sample Plugin",
          version: "1.2.0",
          status: "enabled",
          status_detail: null,
        },
        {
          plugin_id: "other-plugin",
          name: "other-plugin",
          version: "1.2.0",
          status: "crashed",
          status_detail: "exited with code 3",
        },
      ],
    });
  });

  it("get describes one plugin without its settings values", async () => {
    const result = await dispatchCommand(
      "plugins",
      { action: "get", plugin_id: "  sample-plugin\r\n" },
      operator,
    );

    expect(result).toEqual({
      plugin_id: "sample-plugin",
      name: "Sample Plugin",
      version: "1.2.0",
      status: "enabled",
      status_detail: null,
      previous_version: "1.1.0",
      permissions: ["ui", "chat.send"],
      enabled_session_ids: ["chat-1"],
      chat_toolbar_toggles: [{ id: "main", label: "Sample switch" }],
      message_actions: [{ id: "inspect", label: "Inspect reply" }],
      status_pills: [{ id: "busy", label: "Sample busy" }],
      settings: [
        { key: "token", label: "Access token", type: "string" },
        { key: "level", label: "Level", type: "number" },
      ],
    });
    expect(JSON.stringify(result)).not.toContain("invented-secret");
  });

  it("get refuses an id no installed plugin has", async () => {
    await expect(
      dispatchCommand(
        "plugins",
        { action: "get", plugin_id: "missing" },
        operator,
      ),
    ).rejects.toMatchObject({
      code: "plugin_not_found",
      message: expect.stringContaining("flockctl plugin list"),
    });
  });

  it("rejects unknown arguments, a missing id and mutating actions", async () => {
    await expect(
      dispatchCommand("plugins", { action: "list", enabled: true }, operator),
    ).rejects.toMatchObject({ code: "invalid_args" });
    await expect(
      dispatchCommand("plugins", { action: "get" }, operator),
    ).rejects.toMatchObject({ code: "invalid_args" });
    await expect(
      dispatchCommand("plugins", { action: "get", plugin_id: "  " }, operator),
    ).rejects.toMatchObject({ code: "invalid_args" });
    for (const action of ["install", "enable", "disable", "uninstall"]) {
      await expect(
        dispatchCommand(
          "plugins",
          { action, plugin_id: "sample-plugin" },
          operator,
        ),
      ).rejects.toMatchObject({ code: "unknown_action" });
    }
    expect(listPlugins).not.toHaveBeenCalled();
  });
});

import { i18n } from "@/shared/i18n";
import en from "@/shared/i18n/locales/en/plugins.json";
import type { PluginHostSnapshot, PluginInfo } from "../api/plugins";

/** Makes the feature's strings available to a test without the app's loader. */
export function loadPluginStrings() {
  i18n.addResourceBundle("en", "plugins", en, true, true);
}

export function samplePlugin(overrides: Partial<PluginInfo> = {}): PluginInfo {
  return {
    id: "sample-plugin",
    name: "Sample Plugin",
    version: "1.2.0",
    status: "enabled",
    permissions: ["ui", "chat.send"],
    contributions: {
      chatToolbarToggles: [
        { id: "main", label: "Sample switch", description: "Sample for chat" },
      ],
      messageActions: [
        { id: "inspect", label: "Inspect reply", roles: ["assistant"] },
      ],
      statusPills: [{ id: "busy", label: "Sample busy" }],
      settings: [],
      commands: [],
      sidebarViews: [],
    },
    settingsValues: {},
    ...overrides,
  };
}

export function sampleSnapshot(
  overrides: Partial<PluginHostSnapshot> = {},
): PluginHostSnapshot {
  return {
    plugins: [samplePlugin()],
    chatEnabled: { "chat-1": ["sample-plugin"] },
    statusPills: [],
    messageActionStates: [],
    historyAuthorities: {},
    ...overrides,
  };
}

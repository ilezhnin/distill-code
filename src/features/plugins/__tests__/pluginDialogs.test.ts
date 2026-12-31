import { invoke } from "@tauri-apps/api/core";
import { expect, it, vi } from "vitest";
import { i18n } from "@/shared/i18n";
import {
  installPluginPackage,
  setPluginChatEnabled,
  sidebarStart,
} from "../api/plugins";

vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {},
  invoke: vi.fn(),
}));

it.each([
  "en",
  "es",
])("uses the resolved %s locale for every native plugin review", async (language) => {
  await i18n.changeLanguage(language);
  const request = { op: "check", ticket: "ticket" } as const;
  await installPluginPackage("example.flockplugin", vi.fn());
  await setPluginChatEnabled("example", "chat", true, "ticket");
  await sidebarStart(request);

  expect(invoke).toHaveBeenCalledWith(
    "plugin_install_package",
    expect.objectContaining({ language }),
  );
  expect(invoke).toHaveBeenCalledWith("plugin_set_chat_enabled", {
    pluginId: "example",
    sessionId: "chat",
    enabled: true,
    sidebarTicket: "ticket",
    language,
  });
  expect(invoke).toHaveBeenCalledWith("plugin_sidebar_start", {
    request,
    language,
  });
});

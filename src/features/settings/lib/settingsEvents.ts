export const OPEN_SETTINGS_EVENT = "flock:open-settings";

export interface AgentBuilderProviderSetupReturnTarget {
  type: "agent-builder-provider-setup";
  sessionId: string;
  providerId: string;
}

export interface PendingPluginTarget {
  pluginId?: string;
  pluginTab?: string;
}

export interface OpenSettingsEventDetail {
  section?: string;
  returnTarget?: AgentBuilderProviderSetupReturnTarget;
  pluginId?: string;
  pluginTab?: string;
}

let pendingPluginTarget: PendingPluginTarget | null = null;

/** Consumes and clears the one-shot plugin deep-link target, if any. */
export function consumePendingPluginTarget(): PendingPluginTarget | null {
  const target = pendingPluginTarget;
  pendingPluginTarget = null;
  return target;
}

export function requestOpenSettings(
  section?: string,
  detail: Omit<OpenSettingsEventDetail, "section"> = {},
) {
  if (detail.pluginId || detail.pluginTab) {
    pendingPluginTarget = {
      ...(detail.pluginId ? { pluginId: detail.pluginId } : {}),
      ...(detail.pluginTab ? { pluginTab: detail.pluginTab } : {}),
    };
  } else {
    pendingPluginTarget = null;
  }

  if (typeof window === "undefined") {
    return;
  }

  const eventDetail: OpenSettingsEventDetail = {};
  if (section) {
    eventDetail.section = section;
  }
  if (detail.returnTarget) {
    eventDetail.returnTarget = detail.returnTarget;
  }
  if (detail.pluginId) {
    eventDetail.pluginId = detail.pluginId;
  }
  if (detail.pluginTab) {
    eventDetail.pluginTab = detail.pluginTab;
  }

  window.dispatchEvent(
    new CustomEvent(OPEN_SETTINGS_EVENT, {
      detail: Object.keys(eventDetail).length > 0 ? eventDetail : undefined,
    }),
  );
}

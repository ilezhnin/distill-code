import {
  ClientSideConnection,
  type Agent,
  type Client,
  type Stream,
} from "@agentclientprotocol/sdk";

import type { MessagePart } from "@/shared/types/messageParts";
import type { HistoryPage } from "./acpHistory";
import type { SessionNotification } from "@agentclientprotocol/sdk";
import type {
  ArchiveObservation,
  ComputerUseState,
  CreateSourceRequest,
  HostContextUsage,
  HostSessionInfo,
  ListSourcesRequest,
  McpExtension,
  McpExtensionEntry,
  PreferenceValue,
  ProviderInventoryEntry,
  ProviderSupportedModelsResponse,
  ScratchAllocation,
  ScratchMember,
  ScratchReceipt,
  ScratchRelease,
  ScratchRoot,
  SessionMessageRemoveResponse,
  SessionMessageUpdateResponse,
  SessionTranscript,
  SourceEntry,
  SourceScope,
  SourceType,
  SteerSessionResponse,
  UpdateSourceRequest,
} from "./hostTypes";

const EXT_PREFIX = "_flock/";

type Params = object;

/**
 * Typed access to the agent host's extension methods. Every call goes
 * through the same JSON-RPC connection as core ACP.
 */
export class HostExt {
  constructor(private readonly conn: ClientSideConnection) {}

  private call<T>(method: string, params: Params = {}): Promise<T> {
    return this.conn.extMethod(
      `${EXT_PREFIX}${method}`,
      params as Record<string, unknown>,
    ) as Promise<T>;
  }

  // Sessions
  sessionInfo(params: { sessionId: string }) {
    return this.call<{ session: HostSessionInfo }>("session/info", params);
  }
  sessionsContextUsage(params: { sessionIds: string[] }) {
    return this.call<{ usage: HostContextUsage[] }>(
      "sessions/context_usage",
      params,
    );
  }
  sessionRename(params: { sessionId: string; title: string }) {
    return this.call<Params>("session/rename", params);
  }
  sessionSetAccount(params: { sessionId: string; accountId: string }) {
    return this.call<Record<string, unknown>>("sessions/set_account", params);
  }
  sessionPrepareAccount(params: { sessionId: string }) {
    return this.call<Record<string, unknown>>(
      "sessions/prepare_account",
      params,
    );
  }
  sessionArchive(params: { sessionId: string }) {
    return this.call<Params>("session/archive", params);
  }
  sessionArchiveIfUnchanged(params: {
    sessionId: string;
    observed: ArchiveObservation;
  }) {
    return this.call<{ archived: boolean }>(
      "session/archive_if_unchanged",
      params,
    );
  }
  sessionUnarchive(params: { sessionId: string }) {
    return this.call<Params>("session/unarchive", params);
  }
  sessionProjectUpdate(params: {
    sessionId: string;
    projectId?: string | null;
  }) {
    return this.call<Params>("session/project/update", params);
  }
  sessionWorkingDirUpdate(params: { sessionId: string; workingDir: string }) {
    return this.call<Params>("session/working_dir/update", params);
  }
  sessionComputerUseRead(params: { sessionId: string }) {
    return this.call<ComputerUseState>("session/computer_use/read", params);
  }
  sessionComputerUseUpdate(params: { sessionId: string; enabled: boolean }) {
    return this.call<ComputerUseState>("session/computer_use/update", params);
  }
  scratchBind(
    params: {
      sessionId: string;
      parentSessionId: string;
    } & ((ScratchRoot & { waveId: string }) | { waveId?: never }),
  ) {
    return this.call<void>("session/scratch/bind", params);
  }
  scratchPending(
    params: ScratchRoot | { sessionId: string } | { afterGeneration?: string },
  ) {
    return this.call<{
      nextGeneration: string | null;
      members: ScratchAllocation[];
      consumerSessionIds: string[];
    }>("scratch/pending", params);
  }
  scratchSettle(
    params: (ScratchMember | { receipt: ScratchReceipt }) & {
      consumersIdle: true;
    },
  ) {
    return this.call<ScratchRelease>("scratch/settle", params);
  }
  scratchConfirmArchived(
    params: ScratchMember & { confirmed: true; consumersIdle: true },
  ) {
    return this.call<ScratchRelease>(
      "session/scratch/confirm_archived",
      params,
    );
  }
  sessionSteer(params: Params) {
    return this.call<SteerSessionResponse>("session/steer", params);
  }
  sessionExtensionsList(params: { sessionId: string }) {
    return this.call<{ extensions: McpExtension[] }>(
      "session/extensions/list",
      params,
    );
  }
  sessionExtensionsRemove(params: { sessionId: string; name: string }) {
    return this.call<Params>("session/extensions/remove", params);
  }
  sessionMessages(params: { sessionId: string; limit?: number }) {
    return this.call<SessionTranscript>("session/messages", params);
  }
  sessionImportTranscript(params: { sessionId: string; text: string }) {
    return this.call<{
      messageCount: number;
      lastSnippet?: string | null;
      title?: string | null;
    }>("session/import_transcript", params);
  }
  sessionHistory(params: { sessionId: string; beforeEventId: number }) {
    return this.call<HistoryPage>("session/history", params);
  }
  sessionHistoryResult(params: { sessionId: string; eventId: number }) {
    return this.call<SessionNotification>("session/history/result", params);
  }
  sessionMessageUpdate(params: {
    sessionId: string;
    messageId: string;
    role: "user" | "assistant";
    text: string;
    part?: MessagePart;
  }) {
    return this.call<SessionMessageUpdateResponse>(
      "session/message/update",
      params,
    );
  }
  sessionMessageRemove(params: {
    sessionId: string;
    messageId: string;
    role: "user" | "assistant";
    part?: MessagePart;
  }) {
    return this.call<SessionMessageRemoveResponse>(
      "session/message/remove",
      params,
    );
  }

  // Preferences, settings
  preferencesRead(params: { keys?: string[] } = {}) {
    return this.call<{ values: PreferenceValue[] }>("preferences/read", params);
  }
  preferencesSave(params: { values?: PreferenceValue[] }) {
    return this.call<Params>("preferences/save", params);
  }
  preferencesRemove(params: { keys?: string[] }) {
    return this.call<Params>("preferences/remove", params);
  }
  settingsRead(params: { key: string }) {
    return this.call<{ value: unknown }>("settings/read", params);
  }
  settingsSave(params: { key: string; value: unknown }) {
    return this.call<Params>("settings/save", params);
  }

  // MCP servers
  configExtensionsList(params: Params = {}) {
    return this.call<{ extensions: McpExtensionEntry[]; warnings?: string[] }>(
      "config/extensions/list",
      params,
    );
  }
  configExtensionsAdd(params: { extension: McpExtension; enabled?: boolean }) {
    return this.call<Params>("config/extensions/add", params);
  }
  configExtensionsRemove(params: { configKey: string }) {
    return this.call<Params>("config/extensions/remove", params);
  }
  configExtensionsSetEnabled(params: { configKey: string; enabled: boolean }) {
    return this.call<Params>("config/extensions/set_enabled", params);
  }

  // Harness inventory
  providersList(params: Params = {}) {
    return this.call<{ providers: ProviderInventoryEntry[] }>(
      "providers/list",
      params,
    );
  }
  providersSupportedModelsList(params: {
    providerId: string;
    accountId?: string;
    /** Forget a CLI that failed to start earlier in this run and start it
     *  again; sent once after news from the operator (a sign-in, a setup). */
    retryFailedStart?: boolean;
  }) {
    return this.call<ProviderSupportedModelsResponse>(
      "providers/supported_models/list",
      params,
    );
  }
  providersInventoryRefresh(params: { providerId: string }) {
    return this.call<{ providerId: string; models: unknown[] }>(
      "providers/inventory/refresh",
      params,
    );
  }

  // Sources (skills, agents, projects)
  sourcesList(params: ListSourcesRequest = {}) {
    return this.call<{ sources: SourceEntry[] }>("sources/list", params);
  }
  sourcesCreate(params: CreateSourceRequest) {
    return this.call<{ source: SourceEntry }>("sources/create", params);
  }
  sourcesUpdate(params: UpdateSourceRequest) {
    return this.call<{ source: SourceEntry }>("sources/update", params);
  }
  sourcesDelete(params: { type: SourceType; path: string }) {
    return this.call<Params>("sources/delete", params);
  }
  sourcesExport(params: { type: SourceType; path: string }) {
    return this.call<{ json: string; filename: string }>(
      "sources/export",
      params,
    );
  }
  sourcesImport(params: {
    data: string;
    target: SourceScope;
    /** The kind the importing screen takes; the host refuses any other. */
    type: Extract<SourceType, "skill" | "agent">;
  }) {
    return this.call<{ sources: SourceEntry[] }>("sources/import", params);
  }
}

/**
 * The renderer's ACP client: a plain `ClientSideConnection` plus the host
 * extension namespace.
 */
export class HostClient extends ClientSideConnection {
  readonly host: HostExt;

  constructor(toClient: (agent: Agent) => Client, stream: Stream) {
    super(toClient, stream);
    this.host = new HostExt(this);
  }
}

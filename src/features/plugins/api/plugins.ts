import { Channel, invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { i18n } from "@/shared/i18n";

/** What the host says about an installed plugin's condition. */
export type PluginStatus =
  | "enabled"
  | "disabled"
  | "crashed"
  | "tampered"
  | "incompatible"
  | "migration-failed";

export const PLUGIN_STATUSES: readonly PluginStatus[] = [
  "enabled",
  "disabled",
  "crashed",
  "tampered",
  "incompatible",
  "migration-failed",
];

/** Icons a contribution may name. Anything else falls back to the default. */
export type PluginContributionIcon =
  | "audio"
  | "bell"
  | "bolt"
  | "eye"
  | "message"
  | "microphone"
  | "sparkles"
  | "volume";

/** Icons an action may show while it runs. */
export type PluginActiveIcon = "stop";

/** A switch the plugin adds to the chat composer toolbar. */
export interface PluginChatToolbarToggleDescriptor {
  id: string;
  label: string;
  description?: string;
  icon?: PluginContributionIcon;
}

/** An action the plugin adds under a chat message. */
export interface PluginMessageActionDescriptor {
  id: string;
  label: string;
  icon?: PluginContributionIcon;
  /** Whose messages get the action. Absent means both. */
  roles?: ("user" | "assistant")[];
  /** The button's name while the action runs. With it a click also stops. */
  activeLabel?: string;
  activeIcon?: PluginActiveIcon;
  /** Offered only in chats the plugin is switched on for. */
  requiresChatOn?: boolean;
}

/** A status pill the plugin may show in a chat. */
export interface PluginStatusPillDescriptor {
  id: string;
  label: string;
  icon?: PluginContributionIcon;
}

export type PluginSettingValue = string | number | boolean;

/** Holds when the field `key` has one of these values. */
export interface PluginRule {
  key: string;
  is: PluginSettingValue[];
}

interface PluginSettingFieldBase {
  key: string;
  label: string;
  description?: string;
  /** The heading a setting is listed under. */
  group?: string;
  /**
   * When a setting is shown. Its value is kept and sent to the plugin either
   * way.
   */
  visibleWhen?: PluginRule;
}

/** One field of a plugin's settings form, as its manifest describes it. */
export type PluginSettingField =
  | (PluginSettingFieldBase & { type: "boolean"; default?: boolean })
  | (PluginSettingFieldBase & {
      type: "string";
      default?: string;
      placeholder?: string;
    })
  | (PluginSettingFieldBase & {
      type: "number";
      default?: number;
      min?: number;
      max?: number;
      step?: number;
    })
  | (PluginSettingFieldBase & {
      type: "select";
      default?: string;
      /** A chat-independent command for preparing the selected option. */
      setupCommand?: string;
      options: { value: string; label: string }[];
    });

/** One field of a command's form. A required one must be filled in. */
export type PluginCommandField = { required?: boolean } & (
  | Exclude<PluginSettingField, { type: "string" }>
  | (Extract<PluginSettingField, { type: "string" }> &
      (
        | { multiline?: boolean; fileExtensions?: never }
        | { fileExtensions: string[]; multiline?: never }
      ))
);

/** A command the plugin runs on request, as its manifest declares it. */
export interface PluginCommandDescriptor {
  id: string;
  label: string;
  description?: string;
  /** What the operator fills in before the command runs. Absent means nothing. */
  fields?: PluginCommandField[];
  /** The heading the command is listed under. */
  group?: string;
  /** Rarely needed: listed under "More actions". */
  advanced?: boolean;
  /** Acts on a chat the plugin is on for: always, or as the form stands. */
  requiresChatOn?: true | PluginRule;
}

/** One tab on a sidebar item page. */
export interface PluginSidebarViewSection {
  title: string;
  /** Ids of the plugin's commands the tab lists. */
  commands: string[];
}

/**
 * A page the plugin adds to the sidebar: a list of its own items. The page
 * reads the items from `listCommand`, run with no chat. That command answers
 * a list, or an object with `items`, of
 * `{ id, name?, subtitle?, primary?, count?, quiet?, chatId?, avatar? }`.
 */
export interface PluginSidebarViewDescriptor {
  id: string;
  label: string;
  description?: string;
  icon?: PluginContributionIcon;
  /** Shows the first items under the sidebar entry while the sidebar is open. */
  previewInSidebar?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
  createLabel?: string;
  primarySectionTitle?: string;
  primarySectionDescription?: string;
  secondarySectionTitle?: string;
  secondarySectionDescription?: string;
  listCommand: string;
  createCommand?: string;
  detailCommand?: string;
  avatarCommand?: string;
  primaryCommand?: string;
  deleteCommand?: string;
  /** Run in the chat an item is opened in, with `bindChat: true`. */
  startChatCommand?: string;
  /** The member of a command's `args` that carries the item's id. */
  itemArg?: string;
  configureSections?: PluginSidebarViewSection[];
}

export interface PluginSidebarItemSectionDescriptor
  extends PluginSidebarViewSection {
  id: string;
  detailCommand?: string;
}

export interface PluginContributions {
  chatToolbarToggles: PluginChatToolbarToggleDescriptor[];
  messageActions: PluginMessageActionDescriptor[];
  statusPills: PluginStatusPillDescriptor[];
  settings: PluginSettingField[];
  commands: PluginCommandDescriptor[];
  sidebarViews: PluginSidebarViewDescriptor[];
  sidebarItemSections?: PluginSidebarItemSectionDescriptor[];
}

/** An installed plugin as the host reports it. */
export interface PluginInfo {
  activationId?: string;
  id: string;
  /** The name the manifest gives for people. The id is shown when absent. */
  name?: string;
  /** What the plugin is for, in its manifest's words. */
  description?: string;
  version: string;
  status: PluginStatus;
  /** Why the plugin is in a failed status, in the host's words. */
  statusDetail?: string;
  /** Permission names from the manifest, such as `chat.send`. */
  permissions: string[];
  /** The version a rollback returns to, when an earlier one is kept. */
  previousVersion?: string;
  contributions: PluginContributions;
  settingsValues: Record<string, PluginSettingValue>;
}

/** A pill a plugin is showing right now in one chat. */
export interface PluginActiveStatusPill {
  pluginId: string;
  pillId: string;
  sessionId: string;
  /** Text that replaces the descriptor's label while the pill is shown. */
  text?: string;
  tone?: "neutral" | "error";
}

/** A message action that runs, or that ended with an error. */
export interface PluginActiveMessageAction {
  pluginId: string;
  actionId: string;
  sessionId: string;
  messageId: string;
  /** The run this entry shows, as the host numbered it. Stop sends it back. */
  generation: number;
  active: boolean;
  error?: string;
}

export interface SidebarVisibility {
  hiddenIds: string[];
  hasPin: boolean;
  revealed: boolean;
}

type SidebarStartRequest =
  | { op: "begin"; pluginId: string; viewId: string; itemId: string }
  | { op: "created"; ticket: string; sessionId: string }
  | { op: "check"; ticket: string }
  | { op: "cancel"; ticket: string };
export type SidebarStart =
  | { state: "create"; ticket: string }
  | { state: "cancelled" }
  | { state: "pending"; ticket: string; sessionId: string }
  | { state: "bound"; sessionId: string };
export function sidebarStart(request: SidebarStartRequest) {
  return invoke<SidebarStart>("plugin_sidebar_start", {
    request,
    language: i18n.resolvedLanguage,
  });
}

export function restorePluginChat(pluginId: string, sessionId: string) {
  return invoke<boolean>("plugin_restore_chat", { pluginId, sessionId });
}

export function updateSidebarVisibility(
  pluginId: string,
  viewId: string,
  hiddenIds: string[],
  pinAction: "keep" | "remove" | { set: string },
  revealAfterSave: boolean,
  currentPin?: string,
) {
  return invoke<void>("plugin_sidebar_visibility_update", {
    pluginId,
    viewId,
    hiddenIds,
    pinAction,
    currentPin,
    revealAfterSave,
  });
}

export function unlockSidebarVisibility(
  pluginId: string,
  viewId: string,
  pin: string,
) {
  return invoke<void>("plugin_sidebar_visibility_unlock", {
    pluginId,
    viewId,
    pin,
  });
}

export function lockSidebarVisibility(pluginId: string, viewId: string) {
  return invoke<void>("plugin_sidebar_visibility_lock", { pluginId, viewId });
}

/** Everything the renderer shows about plugins. */
export interface PluginHostSnapshot {
  snapshotRevision?: string;
  sidebarLinks?: Record<string, Record<string, string>>;
  contextByChat?: Record<
    string,
    {
      pluginId: string;
      revision: string;
      state: "active" | "withheld" | "empty";
      includedBlocks: number;
      includedChars: number;
      withheld: boolean;
    }
  >;
  registryErrors?: { pluginId: string; code: string; retryable: boolean }[];
  sidebarOwnedChats?: Record<string, string[]>;
  sidebarVisibility?: Record<string, SidebarVisibility>;
  plugins: PluginInfo[];
  /** Session id to the ids of the plugins switched on for that chat. */
  chatEnabled: Record<string, string[]>;
  statusPills: PluginActiveStatusPill[];
  messageActionStates: PluginActiveMessageAction[];
  /**
   * Session id to the id of the plugin that keeps that chat's history. Such a
   * chat writes nothing to the operator's memory.
   */
  historyAuthorities: Record<string, string>;
}

export interface PluginActionInvocation {
  sidebarTicket?: string;
  pluginId: string;
  actionId: string;
  /** The chat it runs in. Empty for a command run on the plugin itself. */
  sessionId: string;
  messageId?: string;
  /** The object a command takes. */
  args?: Record<string, unknown>;
  /** Start or stop, for an action that can do both. */
  on?: boolean;
  /** The run to stop, as the entry its button was drawn from names it. */
  generation?: number;
}

/** Text a plugin wrote for one chat's message box. */
export interface PluginDraftText {
  sessionId: string;
  /** The capture the text was said in. Text of one capture replaces itself. */
  capture: string;
  text: string;
  revision: number;
}

/** A notice a plugin shows. Its text is one plain line the host bounded. */
export interface PluginNotification {
  pluginId: string;
  name?: string | null;
  title?: string | null;
  text: string;
  tone: "neutral" | "error";
  sessionId?: string | null;
}

/** A turn a plugin starts in a chat on its own account. */
export interface PluginChatSend {
  /** Host identity for a guarded background turn. Never forwarded to ACP. */
  pluginActivity?: string | null;
  dispatchId: string;
  sessionId: string;
  text: string;
}

/**
 * Marks a prompt as a turn a plugin asked for. The agent host reads it where
 * the turn starts: such a turn does not start after the operator's Stop, and
 * its start does not end one.
 */
export const PLUGIN_TURN_PROMPT_METADATA = { flockPluginTurn: true } as const;

export const PLUGIN_STATE_EVENT = "plugin-state-changed";
export const PLUGIN_DRAFT_SET_EVENT = "plugin-draft-set";
export const PLUGIN_OPERATOR_SUBMIT_EVENT = "plugin-operator-submit";
export const PLUGIN_NOTIFICATION_EVENT = "plugin-notification";
export const PLUGIN_CHAT_SEND_EVENT = "plugin-chat-send";

export function listPlugins() {
  return invoke<PluginHostSnapshot>("plugin_list");
}

export function getPlugin(pluginId: string) {
  return invoke<PluginInfo>("plugin_get", { pluginId });
}

export interface PackageReview {
  id: string;
  version: string;
  summary: string;
  files: { path: string; text: string }[];
  replyTo: string;
}

export function installPluginPackage(
  packagePath: string,
  showReview: (review: PackageReview) => void,
) {
  const review = new Channel<PackageReview>();
  review.onmessage = showReview;
  return invoke<PluginInfo>("plugin_install_package", {
    packagePath,
    language: i18n.resolvedLanguage,
    review,
  });
}

/** Continuing only opens the native question. This event cannot approve it. */
export function finishPackageReview(review: PackageReview, proceed: boolean) {
  return emit(review.replyTo, proceed);
}

export function setPluginEnabled(pluginId: string, enabled: boolean) {
  return invoke<PluginInfo>("plugin_set_enabled", { pluginId, enabled });
}

export function rollbackPlugin(pluginId: string) {
  return invoke<PluginInfo>("plugin_rollback", { pluginId });
}

/** Removes the plugin's program. The host keeps the plugin's data. */
export function uninstallPlugin(pluginId: string) {
  return invoke<void>("plugin_uninstall", { pluginId });
}

export function restartPlugin(pluginId: string) {
  return invoke<PluginInfo>("plugin_restart", { pluginId });
}

export function setPluginChatEnabled(
  pluginId: string,
  sessionId: string,
  enabled: boolean,
  sidebarTicket?: string,
) {
  return invoke<void>("plugin_set_chat_enabled", {
    language: i18n.resolvedLanguage,
    sidebarTicket,
    pluginId,
    sessionId,
    enabled,
  });
}

/** Runs the action or command and answers what the plugin answered. */
export function invokePluginAction(invocation: PluginActionInvocation) {
  return invoke<unknown>("plugin_invoke_action", { ...invocation });
}

export function setPluginSetting(
  pluginId: string,
  key: string,
  value: PluginSettingValue,
) {
  return invoke<PluginInfo>("plugin_set_setting", { pluginId, key, value });
}

/** Calls back with the whole state each time the host changes it. */
export function onPluginStateChanged(
  callback: (snapshot: PluginHostSnapshot) => void,
) {
  return listen<PluginHostSnapshot>(PLUGIN_STATE_EVENT, (event) =>
    callback(event.payload),
  );
}

/**
 * Tells the host that the operator changed the text of a chat's message box,
 * or that the box came on screen (`open`) or left it. Text a plugin took
 * down before is refused from then on. `viewId` names the mounted box: a
 * chat open in two views stays open for plugins until both have left.
 */
export function syncPluginDraft(
  sessionId: string,
  viewId: string,
  open: boolean,
) {
  return invoke<number | null>("plugin_sync_draft", {
    sessionId,
    viewId,
    open,
  });
}

export function onPluginDraftSet(callback: (written: PluginDraftText) => void) {
  return listen<PluginDraftText>(PLUGIN_DRAFT_SET_EVENT, (event) =>
    callback(event.payload),
  );
}

export function onPluginOperatorSubmit(
  callback: (written: PluginDraftText) => void,
) {
  return listen<PluginDraftText>(PLUGIN_OPERATOR_SUBMIT_EVENT, (event) =>
    callback(event.payload),
  );
}

/** What became of a message a plugin submitted as the operator's own. */
export interface PluginSubmissionOutcome {
  submitted: PluginDraftText;
  /** Whether the app sent it. `false` when the app refused the send. */
  accepted: boolean;
}

const submissionOutcomeListeners = new Set<
  (outcome: PluginSubmissionOutcome) => void
>();

/**
 * Says what became of a message a plugin submitted. The chat that sends it
 * says so, and the message box hears it: sent text leaves the box, refused
 * text stays there.
 */
export function reportPluginSubmission(outcome: PluginSubmissionOutcome) {
  for (const listener of [...submissionOutcomeListeners]) listener(outcome);
}

export function onPluginSubmissionOutcome(
  callback: (outcome: PluginSubmissionOutcome) => void,
) {
  submissionOutcomeListeners.add(callback);
  return () => {
    submissionOutcomeListeners.delete(callback);
  };
}

export function onPluginNotification(
  callback: (notification: PluginNotification) => void,
) {
  return listen<PluginNotification>(PLUGIN_NOTIFICATION_EVENT, (event) =>
    callback(event.payload),
  );
}

export function onPluginChatSend(callback: (sent: PluginChatSend) => void) {
  return listen<PluginChatSend>(PLUGIN_CHAT_SEND_EVENT, (event) =>
    callback(event.payload),
  );
}

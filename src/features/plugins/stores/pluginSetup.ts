import { z } from "zod/v4";
import {
  invokePluginAction,
  type PluginInfo,
  type PluginSettingField,
} from "../api/plugins";
import { currentSetup, usePluginStore } from "./pluginStore";

type SetupField = Extract<PluginSettingField, { type: "select" }>;

const token = z.string().trim().min(1).max(128);
const stage = z.enum([
  "downloading",
  "verifying",
  "installing",
  "checking",
  "cancelling",
]);
const downloadKind = z.enum(["runtime", "model"]);
const reply = z.discriminatedUnion("state", [
  z.object({
    state: z.literal("installed"),
    token,
    terms: z.string().trim().min(1).max(8192),
    requirements: z.string().trim().min(1).max(512),
    downloadBytes: z.int().nonnegative(),
  }),
  z
    .object({
      state: z.literal("preparing"),
      token,
      stage,
      percent: z.int().min(0).max(100).optional(),
      downloadKind: downloadKind.optional(),
      fileIndex: z.int().positive().optional(),
      fileCount: z.int().positive().optional(),
    })
    .refine(
      ({ stage, downloadKind, fileIndex, fileCount }) =>
        (stage === "downloading" || downloadKind === undefined) &&
        ((fileIndex === undefined && fileCount === undefined) ||
          (stage === "downloading" &&
            fileIndex !== undefined &&
            fileCount !== undefined &&
            fileIndex <= fileCount)),
    ),
  z.object({ state: z.literal("ready") }),
  z
    .object({
      state: z.literal("failed"),
      stage: stage.optional(),
      downloadKind: downloadKind.optional(),
      reason: z.enum([
        "network",
        "storage",
        "hardware",
        "integrity",
        "interrupted",
        "unavailable",
      ]),
    })
    .refine(
      ({ stage, downloadKind }) =>
        stage === "downloading" || downloadKind === undefined,
    ),
]);

type Failure = Extract<z.infer<typeof reply>, { state: "failed" }>;
type Result =
  | z.infer<typeof reply>
  | (Omit<Failure, "reason"> & { reason: "transport" | "invalidReply" })
  | { state: "checking" | "starting" | "cancelling" | "saving" }
  | { state: "refused"; message: string | null };

export interface Setup {
  pluginId: string;
  activationId: string;
  key: string;
  saved?: string;
  value: string;
  result: Result;
}

// A dependent selector can refine its parent's choice. The shared command
// checks the saved pair once and owns one pending selection at a time.
export function setupOwner(plugin: PluginInfo, field: SetupField) {
  const parent = plugin.contributions.settings.find(
    (item) => item.key === field.visibleWhen?.key,
  );
  return parent?.type === "select" && parent.setupCommand === field.setupCommand
    ? parent
    : field;
}

export function setupKey(plugin: PluginInfo, field: SetupField) {
  return JSON.stringify([plugin.id, setupOwner(plugin, field).key]);
}

/**
 * Gives up what was chosen but not kept. The picker of the kept choice then
 * checks that one again.
 */
export function dropSetup(plugin: PluginInfo, field: SetupField) {
  const slot = setupKey(plugin, field);
  usePluginStore.setState(({ setups: { [slot]: _dropped, ...setups } }) => ({
    setups,
  }));
}

type Request = "status" | "review" | "start" | "cancel";

/**
 * Only status and review are automatic, read-only checks. The backend must
 * bind an offer token to the activation, option and terms, and a run token
 * to one job. It acknowledges start/cancel promptly and owns the work in its
 * supervised process. No command holds the plugin's form lock while it runs.
 */
export function requestSetup(
  plugin: PluginInfo,
  field: SetupField,
  value: string,
  op: Request = "status",
  shown?: Setup,
) {
  const { id: pluginId, activationId } = plugin;
  const { key, setupCommand: actionId } = field;
  const slot = setupKey(plugin, field);
  const get = usePluginStore.getState;
  const saved = plugin.settingsValues[key];
  if (
    !activationId ||
    plugin.status !== "enabled" ||
    (saved !== undefined && typeof saved !== "string")
  )
    return;
  const prior = get().setups[slot];
  const same =
    prior &&
    prior === shown &&
    prior.key === key &&
    currentSetup(prior, plugin) &&
    prior.value === value;
  if (op === "start" && (!same || prior.result.state !== "installed")) return;
  if (op === "cancel" && (!same || prior.result.state !== "preparing")) return;
  const target = { pluginId, activationId, key, saved, value };
  let entry: Setup = { ...target, result: { state: "checking" } };
  const active = () =>
    currentSetup(
      entry,
      get().plugins.find((p) => p.id === pluginId),
    );
  if (!active()) return;
  const latest = () => get().setups[slot] === entry && active();
  // Only carry progress across polls of this run, never across a new review.
  let progress: Pick<Failure, "stage" | "downloadKind"> =
    op === "cancel" ? { stage: "cancelling" } : {};
  function show(result: Result) {
    if (result.state === "preparing") {
      progress = { stage: result.stage, downloadKind: result.downloadKind };
    } else if (result.state === "failed" && !result.stage) {
      result = { ...result, ...progress };
    }
    entry = { ...target, result };
    usePluginStore.setState((state) => ({
      setups: { ...state.setups, [slot]: entry },
    }));
  }
  const command = plugin.contributions.commands.find(
    (item) => item.id === actionId,
  );
  if (
    !actionId ||
    !command ||
    command.requiresChatOn ||
    command.fields?.length ||
    !plugin.permissions.includes("ui") ||
    !plugin.permissions.includes("network") ||
    !field.options.some((option) => option.value === value)
  ) {
    show({ state: "failed", reason: "unavailable" });
    return;
  }

  const send = async (operation: Request, token?: string) => {
    if (!latest()) return;
    try {
      const parsed = reply.safeParse(
        await invokePluginAction({
          pluginId,
          actionId,
          sessionId: "",
          args: { op: operation, key, value, ...(token && { token }) },
        }),
      );
      if (!latest()) return;
      if (!parsed.success) {
        show({ state: "failed", reason: "invalidReply" });
        return;
      }
      const result = parsed.data;
      if (result.state === "preparing") {
        if (token && operation !== "start" && token !== result.token) {
          show({ state: "failed", reason: "interrupted" });
          return;
        }
        show(result);
        setTimeout(() => void send("status", result.token), 1000);
        return;
      }
      if (result.state === "ready" && value !== (saved ?? field.default)) {
        if (op === "cancel") {
          show({ state: "failed", reason: "interrupted" });
          return;
        }
        show({ state: "saving" });
        const outcome = await get().setSetting(pluginId, key, value);
        if (!latest()) return;
        if (!outcome.ok) {
          show({ state: "refused", message: outcome.message });
          return;
        }
      }
      show(result);
    } catch {
      // Transport errors can contain process output.
      if (latest()) show({ state: "failed", reason: "transport" });
    }
  };
  show({
    state:
      op === "start" ? "starting" : op === "cancel" ? "cancelling" : "checking",
  });
  void send(
    op,
    (op === "start" || op === "cancel") && prior && "token" in prior.result
      ? prior.result.token
      : undefined,
  );
}

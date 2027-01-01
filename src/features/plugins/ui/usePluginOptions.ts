import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  invokePluginAction,
  type PluginInfo,
  type PluginOptionsPayload,
  type PluginSettingValue,
} from "../api/plugins";
import { parsePluginOptions } from "../lib/pluginOptions";
import { pluginErrorText, usePluginStore } from "../stores/pluginStore";

/** A wait that is over sooner is not mentioned: it would only flicker. */
export const WAIT_SHOWN_AFTER_MS = 300;

/** Whether `running` has been true for longer than `ms`. */
export function useLasting(running: boolean, ms: number): boolean {
  const [lasting, setLasting] = useState(false);
  useEffect(() => {
    if (!running) return;
    const timer = setTimeout(() => setLasting(true), ms);
    return () => {
      clearTimeout(timer);
      setLasting(false);
    };
  }, [running, ms]);
  return lasting;
}

/** What a plugin answers to one read-only command, and how the read stands. */
export interface PluginRead<T> {
  data: T | undefined;
  error: string | null;
  /** Nothing has been read yet. A refresh keeps the data on screen. */
  loading: boolean;
  /** The data was read after the last change the plugin took. */
  fresh: boolean;
  /** The first read has lasted long enough to be mentioned. */
  slow: boolean;
  retry: () => void;
  /**
   * Replaces the data with what `next` makes of it. The answer is dropped
   * when a newer read has started meanwhile. Throws what `next` throws,
   * unless it was dropped.
   */
  extend: (next: (data: T) => Promise<T>) => Promise<void>;
}

/** Runs a read-only command past the form lock, and checks what it answered. */
export async function readPluginCommand<T>(
  request: {
    pluginId: string;
    actionId: string;
    sessionId: string;
    args?: Record<string, PluginSettingValue>;
  },
  parse: (result: unknown) => T,
  malformed: string,
): Promise<T> {
  const { args, ...rest } = request;
  const result = await invokePluginAction({
    ...rest,
    ...(args && Object.keys(args).length > 0 ? { args } : {}),
  });
  try {
    return parse(result);
  } catch {
    // The parser speaks to developers. The operator gets plain words.
    throw new Error(malformed);
  }
}

interface Held<T> {
  key: string;
  /** The revision the data was read at. */
  at?: number;
  data?: T;
  error?: string;
}

/**
 * Reads with `load` while `active`, again after each change the plugin took
 * from the operator, and from scratch for another activation or `request`.
 * An answer that comes after any of these is dropped.
 */
export function usePluginRead<T>({
  plugin,
  request,
  active,
  failed,
  load,
}: {
  plugin: PluginInfo;
  /** Names what is read. Data of another request is never shown. */
  request: string;
  active: boolean;
  failed: string;
  /** `previous` is what a refresh replaces. */
  load: (previous: T | undefined) => Promise<T>;
}): PluginRead<T> {
  const { id: pluginId, activationId, version } = plugin;
  const revision = usePluginStore((state) => state.dataRevision[pluginId] ?? 0);
  const [attempt, setAttempt] = useState(0);
  const [held, setHeld] = useState<Held<T> | null>(null);
  const reading = useRef<{ stale: boolean } | null>(null);
  const key = JSON.stringify([pluginId, activationId, version, request]);
  const current = held?.key === key ? held : undefined;
  const latest = useRef({ load, failed, data: current?.data });
  latest.current = { load, failed, data: current?.data };
  const enabled = active && plugin.status === "enabled";

  // biome-ignore lint/correctness/useExhaustiveDependencies: a revision or a retry repeats the same read
  useEffect(() => {
    if (!enabled) return;
    const run = { stale: false };
    reading.current = run;
    const read = async () => {
      try {
        const data = await latest.current.load(latest.current.data);
        if (!run.stale) setHeld({ key, at: revision, data });
      } catch (error) {
        if (run.stale) return;
        setHeld((before) => ({
          key,
          ...(before?.key === key ? { at: before.at, data: before.data } : {}),
          error: pluginErrorText(error) ?? latest.current.failed,
        }));
      }
    };
    void read();
    return () => {
      run.stale = true;
    };
  }, [enabled, key, revision, attempt]);

  const loading = enabled && !current;
  return {
    data: enabled ? current?.data : undefined,
    error: enabled ? (current?.error ?? null) : null,
    loading,
    fresh: enabled && current?.data !== undefined && current.at === revision,
    slow: useLasting(loading, WAIT_SHOWN_AFTER_MS),
    retry: () => {
      setHeld((before) =>
        before?.key === key && before.data !== undefined
          ? { key, at: before.at, data: before.data }
          : null,
      );
      setAttempt((count) => count + 1);
    },
    extend: async (next) => {
      const run = reading.current;
      const from = current?.data;
      if (!run || run.stale || from === undefined) return;
      try {
        const data = await next(from);
        if (!run.stale) setHeld({ key, at: revision, data });
      } catch (error) {
        if (!run.stale) throw error;
      }
    },
  };
}

export type PluginOptions = PluginRead<PluginOptionsPayload>;

/** The choices `optionsCommand` offers right now. */
export function usePluginOptions({
  plugin,
  optionsCommand,
  sessionId = "",
  active = true,
}: {
  plugin: PluginInfo;
  optionsCommand: string;
  /** A chat the plugin is on for, when the choices are for one. */
  sessionId?: string;
  active?: boolean;
}): PluginOptions {
  const { t } = useTranslation("plugins");
  const failed = t("options.loadFailed");
  return usePluginRead({
    plugin,
    request: JSON.stringify([optionsCommand, sessionId]),
    active,
    failed,
    load: () =>
      readPluginCommand(
        { pluginId: plugin.id, actionId: optionsCommand, sessionId },
        parsePluginOptions,
        failed,
      ),
  });
}

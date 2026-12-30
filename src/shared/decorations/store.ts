import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { useSyncExternalStore } from "react";
import {
  type Selection,
  type Pack,
  type Provider,
  type Snapshot,
  type Key,
  parseSnapshot,
  parsePack,
  sameKey,
  decorationError,
} from "./contract";

export type ActiveDecoration = Selection & { pack: Pack };
export interface DecorationState {
  sequence: string | null;
  active: ActiveDecoration | null;
  pendingMute?: boolean;
  providers: Provider[];
  error: string | null;
  /** Keep retained artwork paused until native confirms the selection on resume. */
  resuming?: boolean;
}
const empty: DecorationState = {
  sequence: null,
  active: null,
  providers: [],
  error: null,
};
let state = empty;
const listeners = new Set<() => void>();
export function subscribeDecorationState(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function getDecorationState(): DecorationState {
  return state;
}
export function useDecorationState(): DecorationState {
  return useSyncExternalStore(subscribeDecorationState, getDecorationState);
}
function publish(next: DecorationState) {
  state = next;
  for (const listener of listeners) listener();
}

function samePack(a: Selection, b: Selection) {
  return (
    a.packId === b.packId &&
    a.key.pluginId === b.key.pluginId &&
    a.key.contributionId === b.key.contributionId &&
    a.key.activationId === b.key.activationId
  );
}

function expired(s: Selection) {
  return s.nextChangeMs !== null && s.nextChangeMs <= Date.now();
}

function connect() {
  let stopped = false;
  let unlisten: UnlistenFn | undefined;
  let connecting = false;
  let sequence = 0n;
  let request = 0;
  let loading: Key | null = null;
  let snapshot: Snapshot | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function clear(error: string | null = null) {
    clearTimeout(timer);
    loading = null;
    snapshot = null;
    publish({ ...empty, error });
  }

  function expire() {
    if (!snapshot) return;
    const active = snapshot.active;
    if (active?.nextChangeMs == null) return;
    const remaining = active.nextChangeMs - Date.now();
    if (remaining > 0) {
      timer = setTimeout(expire, Math.min(remaining, 60000));
      return;
    }
    loading = null;
    const providers = snapshot.providers.filter(
      (p) => p.pluginId !== active.key.pluginId,
    );
    snapshot = { ...snapshot, active: null, providers };
    publish({ ...snapshot, active: null, error: null });
  }

  async function loadPack(selected: Selection) {
    const key = selected.key;
    loading = key;
    try {
      const value = await invoke<unknown>("plugin_decoration_pack", { key });
      if (loading !== key || !snapshot?.active) return;
      const pack = parsePack(value, selected.packId);
      if (expired(snapshot.active)) return expire();
      publish({
        ...state,
        pendingMute: false,
        active: { ...snapshot.active, pack },
      });
    } catch (e) {
      if (loading !== key) return;
      const result = decorationError.safeParse(e);
      publish({
        ...state,
        active: null,
        pendingMute: false,
        error: result.success ? result.data.code : "invalid",
      });
    } finally {
      if (loading === key) loading = null;
    }
  }

  function accept(next: Snapshot) {
    const selected = next.active;
    const prior = state.active;
    const retained =
      selected && prior && !expired(prior) && samePack(prior, selected)
        ? prior.pack
        : null;
    const pending =
      selected &&
      snapshot?.active &&
      samePack(snapshot.active, selected) &&
      loading &&
      sameKey(loading, selected.key);
    if (!pending) loading = null;
    clearTimeout(timer);
    sequence = BigInt(next.sequence);
    snapshot = next;
    if (selected && expired(selected)) {
      expire();
      return;
    }
    publish({
      sequence: next.sequence,
      providers: next.providers,
      error: null,
      pendingMute:
        !retained &&
        selected?.controls.soundEnabled &&
        selected.controls.volume === 0,
      active: selected && retained ? { ...selected, pack: retained } : null,
    });
    expire();
    if (selected && !retained && !pending && snapshot === next)
      void loadPack(selected);
  }

  // An event can overtake the snapshot read. Only a contiguous sequence
  // establishes that a retained pack did not cross an intervening revoke.
  async function refresh(resuming = false) {
    if (!unlisten || stopped) return;
    const id = ++request;
    const observed = sequence;
    if (resuming && snapshot?.active) {
      if (expired(snapshot.active)) expire();
      else publish({ ...state, resuming: true });
    }
    try {
      const value = await invoke<unknown>("plugin_decoration_state", {});
      if (stopped || id !== request) return;
      const next = parseSnapshot(value);
      const n = BigInt(next.sequence);
      if (n < sequence) {
        if (!snapshot || state.resuming) clear("stale");
        return;
      }
      if (n > sequence + 1n && snapshot) clear();
      if (n !== sequence || !snapshot || state.resuming) accept(next);
    } catch {
      if (!stopped && id === request && observed === sequence)
        clear("unavailable");
    }
  }

  function changed(value: unknown) {
    if (stopped) return;
    try {
      const next = parseSnapshot(value);
      const n = BigInt(next.sequence);
      if (n <= sequence) return;
      if (sequence && (n !== sequence + 1n || !snapshot)) {
        sequence = n;
        clear();
        void refresh();
        return;
      }
      accept(next);
    } catch {
      request++;
      clear("invalid");
    }
  }

  async function subscribe() {
    if (connecting || stopped) return;
    connecting = true;
    try {
      const release = await listen<unknown>(
        "plugin-decoration-changed",
        ({ payload }) => changed(payload),
        { target: { kind: "Webview", label: "main" } },
      );
      if (stopped) return release();
      unlisten = release;
      void refresh();
    } catch {
      if (!stopped) clear("unavailable");
    } finally {
      connecting = false;
    }
  }
  function resume() {
    if (unlisten) void refresh(true);
    else void subscribe();
  }
  function visible() {
    if (!document.hidden) resume();
  }
  void subscribe();
  document.addEventListener("visibilitychange", visible, true);
  document.addEventListener("resume", resume, true);
  window.addEventListener("pageshow", resume, true);
  window.addEventListener("online", resume);
  return () => {
    stopped = true;
    document.removeEventListener("visibilitychange", visible, true);
    document.removeEventListener("resume", resume, true);
    window.removeEventListener("pageshow", resume, true);
    window.removeEventListener("online", resume);
    unlisten?.();
    clear();
  };
}

let disconnect: (() => void) | undefined;
let consumers = 0;

export function startDecorationSync(): () => void {
  disconnect ??= connect();
  consumers++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--consumers === 0) {
      disconnect?.();
      disconnect = undefined;
    }
  };
}

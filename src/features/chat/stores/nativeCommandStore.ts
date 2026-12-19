import { create } from "zustand";
import { isRecord } from "@/shared/lib/isRecord";

export interface NativeSlashCommand {
  name: string;
  description: string;
  hint?: string;
}

interface NativeCommandStoreState {
  bySession: Record<string, NativeSlashCommand[]>;
  setSessionCommands: (
    sessionId: string,
    commands: NativeSlashCommand[],
  ) => void;
  clearSessionCommands: (sessionId: string) => void;
}

export const EMPTY_NATIVE_COMMANDS: readonly NativeSlashCommand[] =
  Object.freeze([]);

export function parseAvailableCommands(
  raw: unknown,
): NativeSlashCommand[] | null {
  if (!Array.isArray(raw)) return null;
  const result: NativeSlashCommand[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!isRecord(item) || typeof item.name !== "string") continue;
    const name = item.name.trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const description =
      typeof item.description === "string" ? item.description.trim() : "";
    const inputHint =
      isRecord(item.input) && typeof item.input.hint === "string"
        ? item.input.hint.trim()
        : typeof item.hint === "string"
          ? item.hint.trim()
          : "";
    result.push({
      name,
      description,
      ...(inputHint ? { hint: inputHint } : {}),
    });
  }
  return result;
}

function sameCommandList(
  prev: readonly NativeSlashCommand[] | undefined,
  next: readonly NativeSlashCommand[],
): boolean {
  if (!prev || prev.length !== next.length) return false;
  for (let i = 0; i < prev.length; i++) {
    if (
      prev[i].name !== next[i].name ||
      prev[i].description !== next[i].description ||
      prev[i].hint !== next[i].hint
    ) {
      return false;
    }
  }
  return true;
}

export const useNativeCommandStore = create<NativeCommandStoreState>((set) => ({
  bySession: {},
  setSessionCommands: (sessionId, commands) =>
    set((state) => {
      if (sameCommandList(state.bySession[sessionId], commands)) {
        return state;
      }
      return {
        bySession: {
          ...state.bySession,
          [sessionId]: commands,
        },
      };
    }),
  clearSessionCommands: (sessionId) =>
    set((state) => {
      if (!(sessionId in state.bySession)) return state;
      const next = { ...state.bySession };
      delete next[sessionId];
      return { bySession: next };
    }),
}));

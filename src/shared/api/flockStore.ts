/**
 * JSON document storage under the configured Flock data root.
 * Rust resolves and bounds document paths. Browser previews use localStorage
 * through the higher-level document adapters.
 */

import { invoke } from "@tauri-apps/api/core";
import { invokeWithStartupRetry } from "@/shared/api/invokeWithStartupRetry";

export interface FlockRootInfo {
  root: string;
  /** True when `FLOCK_ROOT` forced it, so the setting is not in charge. */
  forcedByEnvironment: boolean;
}

export interface FlockDocumentChange {
  path: string;
  writerId: string | null;
}

export function isDesktopRuntime(): boolean {
  return typeof window !== "undefined" && Boolean(window.__TAURI_INTERNALS__);
}

export async function getFlockRoot(): Promise<FlockRootInfo | null> {
  if (!isDesktopRuntime()) return null;
  try {
    // Same startup window as the document reads: the first chat can mount
    // before `app.manage` has registered FlockRootState, and a bare
    // invoke that loses that race would look like "there is no root".
    return await invokeWithStartupRetry<FlockRootInfo>("get_flock_root");
  } catch (error) {
    console.error("Failed to read the Flock root:", error);
    return null;
  }
}

/** Records a new root. Takes effect on the next start; nothing is moved. */
export async function setFlockRoot(path: string): Promise<void> {
  await invoke("set_flock_root", { path });
}

export async function readFlockDocument(
  path: string,
  onDigest?: (digest: string) => void,
): Promise<string | null> {
  if (!isDesktopRuntime()) return null;
  // Startup hydration can race the backend's setup; a read that fails there
  // leaves its store unhydrated for the whole run, so ride out that window.
  const result = await invokeWithStartupRetry<string | [string, string] | null>(
    "read_flock_document",
    onDigest ? { path, withDigest: true } : { path },
  );
  if (!Array.isArray(result)) return result;
  onDigest?.(result[1]);
  return result[0];
}

export async function writeFlockDocument(
  path: string,
  contents: string,
  writerId?: string,
  usageBase?: string,
): Promise<string | null> {
  if (!isDesktopRuntime()) return null;
  // Never send a partial document as "contents", even to an older host.
  return invoke(
    "write_flock_document",
    usageBase
      ? { path, usagePatch: [usageBase, contents], writerId }
      : { path, contents, writerId },
  );
}

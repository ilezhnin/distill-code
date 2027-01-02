import { invoke } from "@tauri-apps/api/core";

export interface FileTreeEntry {
  name: string;
  path: string;
  kind: "file" | "directory";
}

export interface AttachmentPathInfo {
  name: string;
  path: string;
  kind: "file" | "directory";
  mimeType?: string | null;
}

export interface FileMentionMatchHighlight {
  /** Which rendered string the indices apply to. */
  target: "filename" | "path";
  /** Char indices (not UTF-16 code units) of matched characters. */
  indices: number[];
}

export interface FileMentionPathEntry {
  resolvedPath: string;
  displayPath: string;
  filename: string;
  kind: "file" | "folder" | "path";
  source: "project" | "session" | "home" | "filesystem";
  /** Match tier assigned by the native matcher (lower is better). */
  matchRank?: number;
  matchHighlight?: FileMentionMatchHighlight;
}

export interface ImageAttachmentPayload {
  base64: string;
  mimeType: string;
}

// The home directory never changes for the lifetime of the app, so resolve it
// once and share the promise across every caller (mention handlers, workspace
// path normalization, git-state keys) instead of re-invoking per mount.
let homeDirRequest: Promise<string> | null = null;
let cachedHomeDir: string | null = null;
const homeDirListeners = new Set<() => void>();

export function getHomeDir(): Promise<string> {
  if (!homeDirRequest) {
    const request = Promise.resolve()
      .then(() => invoke<string>("get_home_dir"))
      .then((dir) => {
        cachedHomeDir = dir;
        for (const listener of [...homeDirListeners]) {
          listener();
        }
        return dir;
      });
    homeDirRequest = request;
    request.catch(() => {
      if (homeDirRequest === request) {
        homeDirRequest = null;
      }
    });
  }
  return homeDirRequest;
}

/** Synchronous read of the already-resolved home directory, or null before
 *  the first successful `getHomeDir()` call settles. */
export function getCachedHomeDir(): string | null {
  return cachedHomeDir;
}

/** Notified once when the home dir resolves. A failed lookup clears the shared
 *  request slot, so any later `getHomeDir()` call retries; subscribers mounted
 *  before that retry still observe its success through this store instead of
 *  staying pinned to the null they read at mount. */
export function subscribeHomeDir(listener: () => void): () => void {
  homeDirListeners.add(listener);
  return () => {
    homeDirListeners.delete(listener);
  };
}

export async function saveExportedAgentFile(
  defaultFilename: string,
  contents: string,
): Promise<string | null> {
  return invoke("save_exported_agent_file", { defaultFilename, contents });
}

export async function saveExportedSessionFile(
  defaultFilename: string,
  contents: string,
): Promise<string | null> {
  return invoke("save_exported_session_file", { defaultFilename, contents });
}

export interface SessionExportItem {
  filename: string;
  contents: string;
}

export interface SessionExportBatchResult {
  folder: string;
  files: string[];
}

export async function saveExportedSessionFiles(
  items: SessionExportItem[],
): Promise<SessionExportBatchResult | null> {
  return invoke("save_exported_session_files", { items });
}

export async function pathExists(path: string): Promise<boolean> {
  return invoke("path_exists", { path });
}

export function localArtifactExists(path: string): Promise<boolean> {
  return invoke("path_exists", { path, localOnly: true });
}

export function inspectLocalTarget(
  path: string,
): Promise<"file" | "directory"> {
  return invoke("open_local_file_checked", {
    request: { action: "inspect", path },
  });
}

export function openLocalFileChecked(path: string): Promise<void> {
  return invoke("open_local_file_checked", {
    request: { action: "open", path },
  });
}

export function openAppFolder(action: "downloads" | "logs"): Promise<void> {
  return invoke("open_local_file_checked", { request: { action } });
}

const assetDirectoryRequests = new Map<string, Promise<void>>();

/**
 * Lets the `asset:` scheme serve files under these folders (see the command's
 * doc). Each existing folder is asked for once per run; the promise settles
 * when the host has widened the scope, so an image request can wait for it.
 * Folders that do not exist yet are omitted from the host's response and
 * evicted from the cache so a later call can allow them once created.
 */
export function allowAssetDirectories(paths: readonly string[]): Promise<void> {
  const fresh = [...new Set(paths)].filter(
    (path) => path.length > 0 && !assetDirectoryRequests.has(path),
  );
  if (fresh.length > 0) {
    const request = invoke<string[] | undefined>("allow_asset_directories", {
      paths: fresh,
    })
      .then((allowed) => {
        if (Array.isArray(allowed)) {
          const allowedSet = new Set(allowed);
          for (const path of fresh) {
            if (!allowedSet.has(path)) {
              assetDirectoryRequests.delete(path);
            }
          }
        }
      })
      .catch(() => {
        for (const path of fresh) assetDirectoryRequests.delete(path);
      });
    for (const path of fresh) assetDirectoryRequests.set(path, request);
  }
  return Promise.all(
    paths.map((path) => assetDirectoryRequests.get(path)),
  ).then(() => undefined);
}

/**
 * Lets the `asset:` scheme serve one user-confirmed image file outside the
 * chat's trusted folders. Never cached so each confirmed open re-runs the
 * host's local-target check against the current filesystem.
 */
export function allowAssetFile(path: string): Promise<void> {
  if (!path) {
    return Promise.reject(new Error("Asset path cannot be empty"));
  }
  return invoke<void>("allow_asset_file", { path });
}

export async function ensureDirectory(path: string): Promise<void> {
  return invoke("ensure_directory", { path });
}

export async function searchFilesForMentions(input: {
  roots: string[];
  query: string;
  maxResults?: number;
}): Promise<FileMentionPathEntry[]> {
  return invoke("search_file_mentions", {
    roots: input.roots,
    query: input.query,
    maxResults: input.maxResults,
  });
}

export async function listDirectoryEntries(
  path: string,
): Promise<FileTreeEntry[]> {
  return invoke("list_directory_entries", { path });
}

export async function inspectAttachmentPaths(
  paths: string[],
): Promise<AttachmentPathInfo[]> {
  return invoke("inspect_attachment_paths", { paths });
}

export async function readImageAttachment(
  path: string,
): Promise<ImageAttachmentPayload> {
  return invoke("read_image_attachment", { path });
}

export interface TextFilePayload {
  contents: string;
  byteSize: number;
  truncated: boolean;
  mimeType?: string | null;
}

export async function readTextFile(path: string): Promise<TextFilePayload> {
  return invoke("read_text_file", { path });
}

export interface FileStatPayload {
  byteSize: string;
  modifiedAtNs: string;
  changedAtNs?: string;
}

export type FileStatErrorKind = "missing" | "other";

/**
 * Narrow a `statFile` rejection to its structured kind. The Tauri command
 * rejects with the serialized `FileStatError`; anything else (IPC failures,
 * mocked rejections) counts as "other".
 */
export function fileStatErrorKind(error: unknown): FileStatErrorKind {
  if (
    typeof error === "object" &&
    error !== null &&
    "kind" in error &&
    (error as { kind: unknown }).kind === "missing"
  ) {
    return "missing";
  }
  return "other";
}

export async function statFile(path: string): Promise<FileStatPayload> {
  return invoke("stat_file", { path });
}

/** A process a renderer record names, and the latest it can have started. */
export interface ProcessProbe {
  pid: number;
  /** Seconds since the epoch; a later process with the same id is not it. */
  startedBySecs: number;
}

/** For each probe, whether its process still runs. Desktop only. */
export async function processesAlive(
  probes: readonly ProcessProbe[],
): Promise<boolean[]> {
  return invoke("processes_alive", { probes });
}

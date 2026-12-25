import { openPath } from "@tauri-apps/plugin-opener";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import type {
  Message,
  ToolCallLocation,
  ToolKind,
} from "@/shared/types/messages";
import {
  allowAssetDirectories,
  inspectAttachmentPaths,
  pathExists,
} from "@/shared/api/system";
import { useResolvedArtifactRoot } from "@/shared/artifacts/useResolvedArtifactRoot";
import { useGitState } from "@/shared/hooks/useGitState";
import { revealInFileManager } from "@/shared/lib/fileManager";
import { ConfirmDialog } from "@/shared/ui/confirm-dialog";
import { LocalMarkdownLinkProvider } from "@/shared/ui/ai-elements/local-link-context";
import { useArtifactViewerStore } from "@/features/chat/stores/artifactViewerStore";
import { useChatSessionStore } from "@/features/chat/stores/chatSessionStore";
import {
  artifactBasename,
  isViewableArtifact,
} from "@/features/chat/lib/artifactViewerTypes";
import {
  isWithinBase,
  isWithinWorkRoots,
} from "@/features/chat/lib/artifactAutoOpenPolicy";
import {
  fileUrlToPath,
  isPathWithin,
  toComparablePath,
  toIdentityKey,
} from "@/shared/lib/pathIdentity";

export interface ArtifactLinkCandidate {
  resolvedPath: string;
  rawPath: string;
  /**
   * True when `resolvedPath` is contained within the session working
   * directory (i.e. not an absolute path or `..`-escape that lands outside
   * the cwd). Consumers that want cwd-scoped behavior (e.g. inline local
   * Markdown images) must check this; it is `false` when there is no session
   * cwd to scope against.
   */
  isWithinSessionCwd: boolean;
  line?: number | null;
}

export interface SessionArtifact {
  resolvedPath: string;
  displayPath: string;
  filename: string;
  directoryPath: string;
  resolvedDirectoryPath: string;
  versionCount: number;
  lastTouchedAt: number;
  kind: "file" | "folder" | "path";
  toolName: string | null;
  toolKind?: ToolKind;
  line?: number | null;
}

export interface ArtifactPolicyContextValue {
  resolveMarkdownHref: (href: string) => ArtifactLinkCandidate | null;
  pathExists: (path: string) => Promise<boolean>;
  /**
   * True when `path` resolves inside one of the places the user pointed this
   * chat at: the session working directory and the other worktrees of its
   * repository, an attached workspace, or the artifact root. This is the
   * policy for *rendering* a local file the agent named — an inline image —
   * where there is no click to confirm: an agent can hand over any `file://`
   * URI or `asset:` URL it likes, and the webview would happily fetch anything
   * the asset scope allows (`$HOME/**`).
   */
  isPathWithinTrustedRoots: (path: string) => boolean;
  /**
   * Settles once the asset scheme may serve files under this chat's trusted
   * folders. Its static scope does not reach projects on other drives.
   */
  ensureAssetAccess: () => Promise<void>;
  openResolvedPath: (path: string) => Promise<void>;
  /**
   * Primary "open this file" action for UI surfaces: viewable files
   * (markdown, images) open in the in-app viewer; everything else opens
   * externally. Resolves the path against the session cwd first.
   */
  openInApp: (path: string, filename?: string) => Promise<void>;
}

const DEFAULT_ACTIONS_CONTEXT_VALUE: ArtifactPolicyContextValue = {
  resolveMarkdownHref: () => null,
  pathExists: async () => false,
  isPathWithinTrustedRoots: () => false,
  ensureAssetAccess: async () => {},
  openResolvedPath: async () => {},
  openInApp: async () => {},
};

const EMPTY_SESSION_ARTIFACTS: readonly SessionArtifact[] = [];

const ArtifactActionsContext = createContext<ArtifactPolicyContextValue>(
  DEFAULT_ACTIONS_CONTEXT_VALUE,
);

const ArtifactListContext = createContext<readonly SessionArtifact[]>(
  EMPTY_SESSION_ARTIFACTS,
);

function normalizePath(path: string): string {
  return path.replace(/\\/g, "/").trim();
}

function normalizeComparablePath(path: string): string {
  return toIdentityKey(path.trim());
}

function parentDir(path: string): string {
  const lastSlash = path.lastIndexOf("/");
  if (lastSlash <= 0) return "/";
  return path.slice(0, lastSlash + 1);
}

function basenameOf(path: string): string {
  const parts = path.split("/").filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

function hasExtension(path: string): boolean {
  const name = basenameOf(path);
  const dot = name.lastIndexOf(".");
  return dot > 0 && dot < name.length - 1;
}

function inferPathKind(path: string): SessionArtifact["kind"] {
  const normalized = normalizePath(path);
  if (normalized.endsWith("/")) return "folder";
  if (hasExtension(normalized)) return "file";
  return "path";
}

/**
 * Extensions whose default "open" verb on Windows executes the file instead
 * of displaying it: programs, scripts (and the script hosts' variants),
 * shortcuts, installers, registry merges, control-panel applets and the
 * other ShellExecute-runs-it families, plus the interpreters a developer
 * machine registers a run verb for (`.py`, `.jar`) and the shell documents
 * that run a command of their own choosing (`.scf`, `.settingcontent-ms`,
 * `.library-ms`). A link or chip that lands on one of these is revealed in
 * the file manager rather than opened, because the click was made to *read*
 * something the agent named, and an agent-written file carries no
 * mark-of-the-web to trigger SmartScreen.
 *
 * This is a denylist and therefore never complete; a type nobody listed here
 * still opens with its default verb. Anything reached through `openInApp`
 * prefers the in-app viewer, which is the allowlist half of the same gate.
 */
const EXECUTABLE_OPEN_EXTENSIONS: ReadonlySet<string> = new Set([
  "exe",
  "com",
  "bat",
  "cmd",
  "lnk",
  "hta",
  "js",
  "jse",
  "vbs",
  "vbe",
  "wsf",
  "wsh",
  "ps1",
  "psm1",
  "msi",
  "msp",
  "scr",
  "reg",
  "url",
  "cpl",
  "inf",
  "pif",
  "application",
  "gadget",
  // Interpreters a developer machine registers a run verb for: the python.org
  // installer associates `.py`/`.pyw`, and a JRE associates `.jar`.
  "py",
  "pyw",
  "pyz",
  "pyzw",
  "jar",
  // Script types whose installer registers a run verb: Git for Windows gives
  // `.sh` to Git Bash unless told not to, the Python launcher runs compiled
  // files, and Ruby, Perl, Tcl, AutoHotkey, AutoIt and Java Web Start
  // register their own.
  "sh",
  "pyc",
  "pyo",
  "rb",
  "rbw",
  "pl",
  "tcl",
  "ahk",
  "au3",
  "jnlp",
  // More script-host spellings of the families above.
  "sct",
  "wsc",
  "ps1xml",
  "psc1",
  "msh",
  "msh1",
  "msh2",
  "mshxml",
  // Shell documents whose "open" verb runs a command or hands the shell a
  // target of the document's choosing.
  "msc",
  "scf",
  "settingcontent-ms",
  "library-ms",
  "searchconnector-ms",
  "search-ms",
  "appref-ms",
  "website",
  // A theme is applied the moment it is opened, and names the files to load.
  "theme",
  "themepack",
  "deskthemepack",
  // Help and diagnostics containers: compiled help runs script in its own
  // host, and a `.diagcab`/`.msdt` package runs a troubleshooter.
  "chm",
  "hlp",
  "diagcab",
  "msdt",
  // Installer transforms and app packages.
  "mst",
  "msix",
  "msixbundle",
  "appx",
  "appxbundle",
  "appinstaller",
  "msu",
  "vsix",
]);

/**
 * True when opening `path` with its default handler would run it rather than
 * show it. Win32 drops trailing dots and spaces from a name before looking
 * it up, so `tool.exe.` is `tool.exe`; the extension is read the same way.
 *
 * A `:` after the last separator names an NTFS alternate data stream
 * (`payload.exe::$DATA`, `notes.txt:run.exe`). `Path::exists` accepts those
 * spellings, and a naive extension read sees `exe::$data` — which is in no
 * denylist. The stream suffix is cut off before the extension is read, and a
 * name that carried one is never treated as an ordinary document: nothing the
 * app links to needs stream syntax.
 */
export function isExecutableOpenTarget(path: string): boolean {
  const { name, namesStream } = openTargetName(path);
  const extension = shellExtension(name);
  return (
    namesStream ||
    (extension !== null && EXECUTABLE_OPEN_EXTENSIONS.has(extension))
  );
}

/**
 * True when the Windows shell reads no extension off the name. Asked to open
 * such a file by its path, the shell first looks for a program that shares
 * the name (`.pif`, `.com`, `.exe`, `.bat`, `.lnk`, `.cmd`) and runs that:
 * `gradlew` starts the `gradlew.bat` beside it. A folder is opened by
 * identity, not by name, so the caller applies this to files only.
 */
export function isExtensionlessOpenTarget(path: string): boolean {
  const { name, namesStream } = openTargetName(path);
  return !namesStream && shellExtension(name) === null;
}

/** The last name of `path` as Win32 looks it up, and whether it named a stream. */
function openTargetName(path: string): { name: string; namesStream: boolean } {
  const rawName = basenameOf(normalizePath(path));
  const streamIndex = rawName.indexOf(":");
  return {
    name: (streamIndex === -1
      ? rawName
      : rawName.slice(0, streamIndex)
    ).replace(/[. ]+$/, ""),
    namesStream: streamIndex !== -1,
  };
}

/**
 * The extension the Windows shell reads off a name: what follows the last
 * dot, wherever that dot is, unless a space follows it. So a file named
 * `.bat` is a batch file, and `run.x y` has no extension.
 */
function shellExtension(name: string): string | null {
  const dot = name.lastIndexOf(".");
  if (dot === -1) return null;
  const extension = name.slice(dot + 1);
  return extension.includes(" ") ? null : extension.toLowerCase();
}

/** Whether `path` is a folder. A path that cannot be inspected is not one. */
async function isFolder(path: string): Promise<boolean> {
  const [info] = await inspectAttachmentPaths([path]);
  return info?.kind === "directory";
}

// "C:/x", "C:\x" and — once the markdown renderer has percent-encoded the
// backslash — "C:%5Cx" all start like a one-letter URL scheme, but they are
// Windows drive paths and must resolve like any other local path.
const WINDOWS_DRIVE_HREF = /^[a-zA-Z]:(?:[\\/]|%5c|%2f)/i;

/**
 * True for a UNC destination — `\\server\share\x`, its percent-encoded
 * `%5C%5Cserver%5C…` spelling (the markdown pipeline encodes backslashes), or
 * the already-slash form `//server/share/x`.
 *
 * These are rejected before anything touches the filesystem. On Windows every
 * filesystem call on a UNC path — `Path::exists` behind `path_exists`
 * included — goes through the SMB redirector: it connects to `server`,
 * negotiates NTLM with the user's credentials, and blocks until the network
 * timeout. `path_exists` is a synchronous Tauri command, so that wait happens
 * on the UI thread. A destination that came out of agent output is never worth
 * either cost, and the test is purely lexical so nothing is probed to make it.
 *
 * Only the *incoming* spelling is tested. A session working directory that is
 * itself on a share is the user's own choice, so a relative destination still
 * resolves against it (and yields a `//server/...` path) as before.
 */
function isUncRootedDestination(destination: string): boolean {
  return normalizePath(decodePathIfEncoded(destination.trim())).startsWith(
    "//",
  );
}

/**
 * True when a markdown destination must not be treated as a local path at all:
 * a real non-`file:` URL scheme, or a UNC destination.
 */
function isBlockedMarkdownDestination(href: string): boolean {
  if (isUncRootedDestination(href)) {
    return true;
  }
  if (WINDOWS_DRIVE_HREF.test(href)) {
    return false;
  }
  if (!/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(href)) {
    return false;
  }

  return !href.toLowerCase().startsWith("file:");
}

function isAbsolutePath(path: string): boolean {
  return path.startsWith("/") || /^[a-zA-Z]:[\\/]/.test(path);
}

function resolveRelativeToBase(base: string, relativePath: string): string {
  const normalizedBase = toComparablePath(base);
  const normalizedRelative = normalizePath(relativePath).replace(/^\.\/+/, "");
  if (!normalizedRelative || normalizedRelative === ".") return normalizedBase;

  const stack = normalizedBase.split("/").filter(Boolean);
  const hasWindowsDriveRoot = /^[a-zA-Z]:$/.test(stack[0] ?? "");
  const hasUncRoot = normalizedBase.startsWith("//") && stack.length >= 2;
  const minimumSegments = hasUncRoot ? 2 : hasWindowsDriveRoot ? 1 : 0;
  for (const segment of normalizedRelative.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      if (stack.length > minimumSegments) stack.pop();
      continue;
    }
    stack.push(segment);
  }

  const resolved = stack.join("/");
  if (hasWindowsDriveRoot) return resolved;
  return hasUncRoot ? `//${resolved}` : `/${resolved}`;
}

// Markdown image/link destinations percent-encode characters that are not
// allowed raw in a URL destination — most commonly spaces (`%20`). Filesystem
// checks (`path_exists`) and `convertFileSrc` both expect a real, decoded path
// (the latter re-encodes internally, so a pre-encoded path would double-encode).
// Decode once here so every consumer works with the true path. Guarded because
// `decodeURIComponent` throws on malformed `%` sequences.
function decodePathIfEncoded(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

function resolvePath(path: string, sessionCwd: string | null): string {
  const trimmed = path.trim();
  const fromFileUrl = fileUrlToPath(trimmed);
  if (fromFileUrl !== null) {
    // `file://server/share/x` decodes to a UNC path and carries the same
    // SMB/NTLM hazard as the raw spelling.
    return fromFileUrl.startsWith("//") ? "" : fromFileUrl;
  }
  if (/^file:/i.test(trimmed)) {
    return "";
  }

  // Decode before normalizing so a percent-encoded backslash (%5C) becomes a
  // separator like a raw one does.
  const normalized = normalizePath(decodePathIfEncoded(path));
  if (!normalized) return "";

  // UNC destination — never resolved and never probed; see
  // isUncRootedDestination for why.
  if (normalized.startsWith("//")) return "";

  if (isAbsolutePath(normalized)) {
    return normalized;
  }

  return sessionCwd
    ? resolveRelativeToBase(sessionCwd, normalized)
    : normalized;
}

function isNonEmptyLocation(
  location: ToolCallLocation,
): location is ToolCallLocation & { path: string } {
  return typeof location.path === "string" && location.path.trim().length > 0;
}

export function collectSessionArtifacts(
  messages: readonly Message[],
  cwd: string | null,
): SessionArtifact[] {
  const artifactMap = new Map<string, SessionArtifact>();

  for (const message of messages) {
    if (message.role !== "assistant") continue;
    if (message.metadata?.userVisible === false) continue;

    for (const block of message.content) {
      if (block.type !== "toolRequest") continue;
      const locations = block.locations?.filter(isNonEmptyLocation) ?? [];

      for (const location of locations) {
        const resolvedPath = resolvePath(location.path, cwd);
        const key = normalizeComparablePath(resolvedPath);
        if (!key) continue;

        const existing = artifactMap.get(key);
        if (existing) {
          existing.versionCount += 1;
          if (message.created > existing.lastTouchedAt) {
            existing.lastTouchedAt = message.created;
            existing.toolName = block.toolName ?? block.name;
            existing.toolKind = block.toolKind;
            existing.line = location.line;
          }
          continue;
        }

        artifactMap.set(key, {
          resolvedPath,
          displayPath: resolvedPath,
          filename: basenameOf(resolvedPath),
          directoryPath: parentDir(resolvedPath),
          resolvedDirectoryPath: parentDir(resolvedPath),
          versionCount: 1,
          lastTouchedAt: message.created,
          kind: inferPathKind(resolvedPath),
          toolName: block.toolName ?? block.name,
          toolKind: block.toolKind,
          line: location.line,
        });
      }
    }
  }

  return Array.from(artifactMap.values()).sort(
    (a, b) => b.lastTouchedAt - a.lastTouchedAt,
  );
}

/**
 * A message's contribution to the artifact signature, or `""` when it
 * contributes nothing.
 */
function computeMessageArtifactFragment(message: Message): string {
  if (message.role !== "assistant") return "";
  // Mirror collectSessionArtifacts: hidden messages never contribute an
  // artifact, so they must not contribute to the signature either —
  // otherwise a hidden tool call would invalidate the cache and publish a
  // new (identical) list, defeating the stability optimization.
  if (message.metadata?.userVisible === false) return "";

  const toolRequestParts = [];
  for (const block of message.content) {
    if (block.type !== "toolRequest") continue;
    const locations = block.locations?.filter(isNonEmptyLocation) ?? [];
    if (locations.length === 0) continue;
    toolRequestParts.push([
      block.toolName ?? block.name,
      block.toolKind ?? null,
      locations.map((location) => [
        normalizePath(location.path),
        location.line ?? null,
      ]),
    ]);
  }

  if (toolRequestParts.length === 0) return "";

  return JSON.stringify([message.created, toolRequestParts]);
}

/**
 * A streamed frame hands us a new `messages` array, but every settled message
 * in it is the same object as last frame — only the one being streamed is
 * rebuilt. Keying the per-message fragment on the message object therefore
 * turns a whole-transcript walk (a `JSON.stringify` per tool-bearing message)
 * into a map lookup per message, so the cost stops growing with session length.
 */
const artifactFragmentCache = new WeakMap<Message, string>();

function getMessageArtifactFragment(message: Message): string {
  const cached = artifactFragmentCache.get(message);
  if (cached !== undefined) return cached;

  const fragment = computeMessageArtifactFragment(message);
  artifactFragmentCache.set(message, fragment);
  return fragment;
}

export function getArtifactSignature(
  messages: readonly Message[],
  cwd: string | null,
): string {
  const parts = ["cwd", cwd ?? ""];

  for (const message of messages) {
    const fragment = getMessageArtifactFragment(message);
    if (fragment) parts.push(fragment);
  }

  return parts.join("\n");
}

interface PendingOpenConfirmation {
  path: string;
  resolve: (confirmed: boolean) => void;
}

export function ArtifactPolicyProvider({
  messages,
  sessionCwd,
  sessionId,
  children,
}: {
  messages: Message[];
  sessionCwd: string | null;
  sessionId?: string | null;
  children: ReactNode;
}) {
  const { t } = useTranslation("chat");
  const openInViewer = useArtifactViewerStore((s) => s.open);
  const normalizedSessionCwd = useMemo(
    () => sessionCwd?.trim() || null,
    [sessionCwd],
  );
  // Places the user has deliberately pointed this chat at. A local target
  // inside one of them opens straight away; anything else is confirmed
  // first, because the path came from agent output (a markdown link, a tool
  // location) rather than from the user.
  const artifactRoot = useResolvedArtifactRoot();
  const workspaceAttachments = useChatSessionStore((state) =>
    sessionId
      ? state.sessions.find((session) => session.id === sessionId)
          ?.workspaceAttachments
      : undefined,
  );
  // The other worktrees of the repository are the same project: agents work in
  // them and report the pictures they took there. The one the chat itself is in
  // is left out, so a chat in a subfolder is not given what lies above it.
  const worktrees = useGitState(normalizedSessionCwd).data?.worktrees;
  const trustedOpenRoots = useMemo(
    () => [
      normalizedSessionCwd,
      artifactRoot,
      ...(workspaceAttachments ?? []).map((attachment) => attachment.path),
      ...(worktrees ?? [])
        .map((worktree) => worktree.path)
        .filter((path) => !isPathWithin(path, normalizedSessionCwd)),
    ],
    [normalizedSessionCwd, artifactRoot, workspaceAttachments, worktrees],
  );
  const [pendingOpen, setPendingOpen] =
    useState<PendingOpenConfirmation | null>(null);
  const pendingOpenRef = useRef<PendingOpenConfirmation | null>(null);
  const artifactCacheRef = useRef<{
    artifacts: SessionArtifact[];
    signature: string;
  } | null>(null);
  const lastOpenAtByPathRef = useRef(new Map<string, number>());

  // Session-scoped provider state must not survive a session identity change:
  // React reuses this provider instance when reconciliation swaps the
  // effective session without unmounting, and a debounce entry from the
  // previous session would silently suppress the first open of the same path
  // in the replacement session. Reset here (render-time, idempotent) instead
  // of requiring every call site to remount via key={sessionId}.
  const providerSessionRef = useRef(sessionId);
  if (providerSessionRef.current !== sessionId) {
    providerSessionRef.current = sessionId;
    lastOpenAtByPathRef.current.clear();
    artifactCacheRef.current = null;
  }

  // Recompute the content signature only when the message list or cwd changes,
  // then recollect artifacts only when that signature changes — keeping the
  // artifact array's identity stable across streaming text chunks that don't
  // touch any tool-call locations. cwd is part of the signature, so a cwd
  // change invalidates the cache on its own.
  const artifactSignature = useMemo(
    () => getArtifactSignature(messages, normalizedSessionCwd),
    [messages, normalizedSessionCwd],
  );
  if (
    !artifactCacheRef.current ||
    artifactCacheRef.current.signature !== artifactSignature
  ) {
    artifactCacheRef.current = {
      artifacts: collectSessionArtifacts(messages, normalizedSessionCwd),
      signature: artifactSignature,
    };
  }
  const artifacts = artifactCacheRef.current.artifacts;

  const resolveMarkdownHref = useCallback(
    (href: string): ArtifactLinkCandidate | null => {
      const trimmed = href.trim();
      if (!trimmed || trimmed.startsWith("#")) return null;
      if (isBlockedMarkdownDestination(trimmed)) return null;

      if (/^file:/i.test(trimmed)) {
        const resolvedPath = resolvePath(trimmed, normalizedSessionCwd);
        if (!resolvedPath) return null;
        return {
          rawPath: trimmed,
          resolvedPath,
          isWithinSessionCwd: isWithinBase(normalizedSessionCwd, resolvedPath),
        };
      }

      const withoutHash = trimmed.split("#")[0];
      const withoutQuery = withoutHash.split("?")[0];
      if (!withoutQuery) return null;

      const resolvedPath = resolvePath(withoutQuery, normalizedSessionCwd);
      if (!resolvedPath) return null;
      return {
        rawPath: withoutQuery,
        resolvedPath,
        isWithinSessionCwd: isWithinBase(normalizedSessionCwd, resolvedPath),
      };
    },
    [normalizedSessionCwd],
  );

  const resolveOpenTarget = useCallback(
    async (path: string): Promise<string | null> => {
      const resolvedPath = resolvePath(path, normalizedSessionCwd);
      // A rejected destination (UNC, an unsafe `file:` URL, empty) must not
      // reach `path_exists` — that call is the hazard, not the open.
      if (!resolvedPath) return null;
      if (await pathExists(resolvedPath)) {
        return resolvedPath;
      }

      return null;
    },
    [normalizedSessionCwd],
  );

  const checkPathExists = useCallback(
    async (path: string) => (await resolveOpenTarget(path)) !== null,
    [resolveOpenTarget],
  );

  const isPathWithinTrustedRoots = useCallback(
    (path: string) => {
      const resolvedPath = resolvePath(path, normalizedSessionCwd);
      if (!resolvedPath) return false;
      return isWithinWorkRoots(trustedOpenRoots, resolvedPath);
    },
    [normalizedSessionCwd, trustedOpenRoots],
  );

  // Asked for as soon as the chat is shown, so an image usually finds its
  // folder allowed already; one about to load still waits for it.
  const ensureAssetAccess = useCallback(
    () =>
      allowAssetDirectories(
        trustedOpenRoots.filter((root): root is string => Boolean(root)),
      ),
    [trustedOpenRoots],
  );
  useEffect(() => {
    void ensureAssetAccess();
  }, [ensureAssetAccess]);

  const settlePendingOpen = useCallback((confirmed: boolean) => {
    const pending = pendingOpenRef.current;
    pendingOpenRef.current = null;
    setPendingOpen(null);
    pending?.resolve(confirmed);
  }, []);

  const confirmOpenOutsideRoots = useCallback(
    (path: string) =>
      new Promise<boolean>((resolve) => {
        // A second request while one is still waiting supersedes it; the
        // earlier caller sees a cancel rather than hanging forever.
        pendingOpenRef.current?.resolve(false);
        const pending = { path, resolve };
        pendingOpenRef.current = pending;
        setPendingOpen(pending);
      }),
    [],
  );

  /**
   * Every external open funnels through here — markdown links, artifact
   * chips, the files list, tool-card locations and `openInApp`'s fallback —
   * so the gate lives here rather than in any one caller:
   *
   * 1. Anything Windows would *run* rather than show is revealed in the file
   *    manager instead, with a notice saying so: a program or script, and a
   *    file without an extension, which the shell answers by running the
   *    program that shares its name.
   * 2. A target outside the session cwd, the attached workspaces and the
   *    artifact root asks first, the way an external URL does.
   */
  const openResolvedPath = useCallback(
    async (path: string) => {
      const resolvedTarget = await resolveOpenTarget(path);
      if (!resolvedTarget) {
        throw new Error(t("tools.fileNotFound", { path }));
      }

      const key = resolvedTarget.trim().toLowerCase();
      const now = Date.now();
      const lastOpenAt = lastOpenAtByPathRef.current.get(key) ?? 0;
      if (now - lastOpenAt < 1200) {
        return;
      }
      lastOpenAtByPathRef.current.set(key, now);

      const revealed = isExecutableOpenTarget(resolvedTarget)
        ? ("openPath.revealedInsteadOfRun" as const)
        : isExtensionlessOpenTarget(resolvedTarget) &&
            !(await isFolder(resolvedTarget))
          ? ("openPath.revealedWithoutExtension" as const)
          : null;
      if (revealed) {
        try {
          await revealInFileManager(resolvedTarget);
        } catch (error) {
          lastOpenAtByPathRef.current.delete(key);
          throw error;
        }
        toast.message(t(revealed, { name: basenameOf(resolvedTarget) }));
        return;
      }

      if (!isWithinWorkRoots(trustedOpenRoots, resolvedTarget)) {
        const confirmed = await confirmOpenOutsideRoots(resolvedTarget);
        if (!confirmed) {
          lastOpenAtByPathRef.current.delete(key);
          return;
        }
      }

      try {
        await openPath(resolvedTarget);
      } catch (error) {
        // A failed hand-off must not consume the debounce window: the user
        // should be able to retry immediately instead of having the retry
        // silently absorbed.
        lastOpenAtByPathRef.current.delete(key);
        throw error;
      }
    },
    [resolveOpenTarget, trustedOpenRoots, confirmOpenOutsideRoots, t],
  );

  const openInApp = useCallback(
    async (path: string, filename?: string) => {
      const resolvedTarget = await resolveOpenTarget(path);
      // Viewable + resolvable + we know the session: open in the viewer.
      if (resolvedTarget && sessionId && isViewableArtifact(resolvedTarget)) {
        openInViewer(sessionId, {
          resolvedPath: resolvedTarget,
          filename: filename ?? artifactBasename(resolvedTarget),
        });
        return;
      }
      // Otherwise fall back to opening externally (also handles not-found).
      await openResolvedPath(path);
    },
    [resolveOpenTarget, sessionId, openInViewer, openResolvedPath],
  );

  const actionsValue = useMemo<ArtifactPolicyContextValue>(
    () => ({
      resolveMarkdownHref,
      pathExists: checkPathExists,
      isPathWithinTrustedRoots,
      ensureAssetAccess,
      openResolvedPath,
      openInApp,
    }),
    [
      checkPathExists,
      ensureAssetAccess,
      isPathWithinTrustedRoots,
      openResolvedPath,
      openInApp,
      resolveMarkdownHref,
    ],
  );

  // Every surface in this chat that renders Markdown — the agent-work panel's
  // progress text, the artifact viewer's preview, reasoning blocks, detail
  // panes — opens a local destination through the same resolution and the same
  // gate. Previously only the message bubble installed a click delegate, so a
  // local link anywhere else fell through to the OS browser as
  // `http://tauri.localhost/<path>`. The message bubble provides its own
  // handler over this one so a failure is reported inside the bubble.
  const openLocalMarkdownLink = useCallback(
    (href: string) => {
      const candidate = resolveMarkdownHref(href);
      if (!candidate) return;
      void openResolvedPath(candidate.resolvedPath).catch((error: unknown) => {
        toast.error(error instanceof Error ? error.message : String(error));
      });
    },
    [resolveMarkdownHref, openResolvedPath],
  );

  return (
    <ArtifactActionsContext.Provider value={actionsValue}>
      <ArtifactListContext.Provider value={artifacts}>
        <LocalMarkdownLinkProvider value={openLocalMarkdownLink}>
          {children}
        </LocalMarkdownLinkProvider>
      </ArtifactListContext.Provider>
      <ConfirmDialog
        open={pendingOpen !== null}
        onOpenChange={(open) => {
          if (!open) settlePendingOpen(false);
        }}
        title={t("openPath.confirmTitle")}
        description={
          <span className="break-all font-mono">{pendingOpen?.path ?? ""}</span>
        }
        cancelLabel={t("openPath.confirmCancel")}
        confirmLabel={t("openPath.confirmOpen")}
        destructive={false}
        onConfirm={() => settlePendingOpen(true)}
      />
    </ArtifactActionsContext.Provider>
  );
}

export function useArtifactActionsContext(): ArtifactPolicyContextValue {
  return useContext(ArtifactActionsContext);
}

export function useSessionArtifacts(): readonly SessionArtifact[] {
  return useContext(ArtifactListContext);
}

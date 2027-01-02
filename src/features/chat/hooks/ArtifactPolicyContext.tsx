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
  allowAssetFile,
  inspectLocalTarget,
  localArtifactExists,
  openLocalFileChecked,
} from "@/shared/api/system";
import { useResolvedArtifactRoot } from "@/shared/artifacts/useResolvedArtifactRoot";
import { useGitState } from "@/shared/hooks/useGitState";
import { isUncOrDeviceRootedPath } from "@/shared/lib/isUncOrDeviceRootedPath";
import { revealInFileManager } from "@/shared/lib/fileManager";
import { ConfirmDialog } from "@/shared/ui/confirm-dialog";
import { LocalMarkdownLinkProvider } from "@/shared/ui/ai-elements/local-link-context";
import { useArtifactViewerStore } from "@/features/chat/stores/artifactViewerStore";
import { useChatSessionStore } from "@/features/chat/stores/chatSessionStore";
import {
  artifactBasename,
  classifyArtifactView,
  fileExtension,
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
   * open in the viewer. Other targets use the same policy as Markdown links.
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

// The viewer's generic text fallback accepts unknown extensions. Require
// an explicit type for files named in a chat, even in trusted folders.
const PREVIEW_EXTENSIONS = new Set([
  ".md",
  ".mdx",
  ".markdown",
  ".txt",
  ".log",
  ".csv",
  ".json",
  ".yaml",
  ".yml",
  ".toml",
  ".xml",
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".svg",
  ".c",
  ".cpp",
  ".h",
  ".hpp",
  ".cs",
  ".rs",
  ".ts",
  ".tsx",
  ".jsx",
  ".css",
  ".html",
  ".sql",
  ".go",
  ".java",
]);

// "C:/x", "C:\x" and — once the markdown renderer has percent-encoded the
// backslash — "C:%5Cx" all start like a one-letter URL scheme, but they are
// Windows drive paths and must resolve like any other local path.
const WINDOWS_DRIVE_HREF = /^[a-zA-Z]:(?:[\\/]|%5c|%2f)/i;

/**
 * True when a markdown destination must not be treated as a local path at all:
 * a real non-`file:` URL scheme, or a UNC destination.
 */
function isBlockedMarkdownDestination(href: string): boolean {
  if (isUncOrDeviceRootedPath(href)) {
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
    return isUncOrDeviceRootedPath(fromFileUrl) ? "" : fromFileUrl;
  }
  if (/^file:/i.test(trimmed)) {
    return "";
  }

  // Decode before normalizing so a percent-encoded backslash (%5C) becomes a
  // separator like a raw one does.
  const normalized = normalizePath(decodePathIfEncoded(path));
  if (!normalized) return "";

  // Even probing a network share could initiate authentication.
  if (isUncOrDeviceRootedPath(normalized)) return "";

  if (isAbsolutePath(normalized)) {
    return normalized;
  }

  if (sessionCwd && isUncOrDeviceRootedPath(sessionCwd)) return "";
  return sessionCwd
    ? toComparablePath([sessionCwd, normalized].join("/"))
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

  const checkPathExists = useCallback(
    async (path: string) => {
      const target = resolvePath(path, normalizedSessionCwd);
      return Boolean(target) && localArtifactExists(target);
    },
    [normalizedSessionCwd],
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

  // Links and chips share this decision. The native command checks again
  // after confirmation, since the filesystem may have changed in the meantime.
  const openResolvedPath = useCallback(
    async (path: string) => {
      // Markdown destinations have already been decoded during resolution.
      const target = isAbsolutePath(path)
        ? path.replace(/\\/g, "/")
        : resolvePath(path, normalizedSessionCwd);
      if (
        !target ||
        !isAbsolutePath(target) ||
        isUncOrDeviceRootedPath(target)
      ) {
        throw new Error(t("openPath.unverified"));
      }
      const key = toIdentityKey(target);
      const now = Date.now();
      if (now - (lastOpenAtByPathRef.current.get(key) ?? 0) < 1200) return;
      lastOpenAtByPathRef.current.set(key, now);

      try {
        const kind = await inspectLocalTarget(target).catch(() => {
          throw new Error(t("openPath.unverified"));
        });
        if (providerSessionRef.current !== sessionId) return;
        const filename = artifactBasename(target);
        const extension = fileExtension(filename);
        const single =
          kind === "file" &&
          filename.split(".").length === 2 &&
          !filename.includes(":");
        const preview =
          single && sessionId && PREVIEW_EXTENSIONS.has(extension);
        if (!preview && !(single && extension === ".pdf")) {
          await revealInFileManager(target);
          toast.message(t("openPath.revealed", { name: filename }));
          return;
        }
        const isTrusted = isWithinWorkRoots(trustedOpenRoots, target);
        if (!isTrusted && !(await confirmOpenOutsideRoots(target))) {
          lastOpenAtByPathRef.current.delete(key);
          return;
        }
        if (providerSessionRef.current !== sessionId) return;
        if (preview && sessionId) {
          if (classifyArtifactView(target) === "image") {
            if (isTrusted) {
              await ensureAssetAccess();
            } else {
              await allowAssetFile(target);
            }
          }
          if (providerSessionRef.current !== sessionId) return;
          openInViewer(sessionId, { resolvedPath: target, filename });
        } else {
          await openLocalFileChecked(target);
        }
      } catch (error) {
        lastOpenAtByPathRef.current.delete(key);
        throw error;
      }
    },
    [
      normalizedSessionCwd,
      sessionId,
      trustedOpenRoots,
      ensureAssetAccess,
      confirmOpenOutsideRoots,
      openInViewer,
      t,
    ],
  );

  const actionsValue = useMemo<ArtifactPolicyContextValue>(
    () => ({
      resolveMarkdownHref,
      pathExists: checkPathExists,
      isPathWithinTrustedRoots,
      ensureAssetAccess,
      openResolvedPath,
      openInApp: openResolvedPath,
    }),
    [
      checkPathExists,
      ensureAssetAccess,
      isPathWithinTrustedRoots,
      openResolvedPath,
      resolveMarkdownHref,
    ],
  );

  // The message bubble reports failures inline. Other Markdown surfaces use a toast.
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

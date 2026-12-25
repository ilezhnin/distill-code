import { convertFileSrc } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { useArtifactActionsContext } from "@/features/chat/hooks/ArtifactPolicyContext";
import { IMAGE_EXTENSION_RE } from "@/features/chat/lib/localImageLinks";
import { assetUrlToPath } from "./resolveImageContentSrc";

function isRemoteOrDataSrc(src: string): boolean {
  // Remote (http/https) and inline (data:/blob:) sources are handled by the
  // browser/CSP directly — only LOCAL file paths are rescued here.
  return /^(https?:|data:|blob:)/i.test(src.trim());
}

/**
 * The `asset:` URL a local image named by agent output may be shown from, or
 * null while it is checked and when it may not be shown.
 *
 * The image must resolve inside the chat's folders (see
 * `isPathWithinTrustedRoots`), carry an image extension and exist. `isLocal`
 * tells a caller that `rawSrc` names a local file, which the webview cannot
 * load by itself; `isAssetUrl`, that it was itself an asset URL, which must
 * never reach an `<img>` unchecked.
 */
export function useLocalImageAssetSrc(rawSrc: string): {
  assetSrc: string | null;
  isLocal: boolean;
  isAssetUrl: boolean;
} {
  const {
    resolveMarkdownHref,
    pathExists,
    isPathWithinTrustedRoots,
    ensureAssetAccess,
  } = useArtifactActionsContext();
  const [assetSrc, setAssetSrc] = useState<string | null>(null);

  // `http://asset.localhost/<encoded path>` names a local file while looking
  // like a remote URL, and Markdown can spell one directly. Left to the
  // "remote" branch it would render straight from the asset scope ($HOME/**),
  // sidestepping the cwd scoping applied here — so it is treated as a local
  // candidate and checked like one.
  const assetPath = rawSrc.length > 0 ? assetUrlToPath(rawSrc) : null;
  const isLocalCandidate =
    rawSrc.length > 0 && (assetPath !== null || !isRemoteOrDataSrc(rawSrc));

  useEffect(() => {
    if (!isLocalCandidate) {
      setAssetSrc(null);
      return;
    }
    let cancelled = false;
    // Clear any previously resolved image immediately so switching between
    // two valid local images never shows the stale one while the new
    // existence check is in flight.
    setAssetSrc(null);
    // An asset URL already carries an absolute path, so it is scoped against
    // the chat's folders directly. A Markdown destination goes through
    // resolveMarkdownHref, which returns null for blocked schemes and
    // resolves relative paths against the session cwd; the resolved path must
    // sit in one of the chat's folders, so absolute paths
    // (`/abs/private.png`) and `..`-escapes that land outside them are
    // rejected.
    let resolvedPath: string | null = null;
    if (assetPath !== null) {
      resolvedPath = isPathWithinTrustedRoots(assetPath) ? assetPath : null;
    } else {
      const candidate = resolveMarkdownHref(rawSrc);
      resolvedPath =
        candidate &&
        (candidate.isWithinSessionCwd ||
          isPathWithinTrustedRoots(candidate.resolvedPath))
          ? candidate.resolvedPath
          : null;
    }
    if (!resolvedPath || !IMAGE_EXTENSION_RE.test(resolvedPath)) {
      return;
    }
    const targetPath = resolvedPath;
    void Promise.all([pathExists(targetPath), ensureAssetAccess()])
      .then(([exists]) => {
        if (cancelled) return;
        setAssetSrc(exists ? convertFileSrc(targetPath, "asset") : null);
      })
      .catch(() => {
        // A failed existence check must not leave a stale image rendered or
        // surface as an unhandled rejection.
        if (!cancelled) setAssetSrc(null);
      });
    return () => {
      cancelled = true;
    };
  }, [
    isLocalCandidate,
    assetPath,
    rawSrc,
    resolveMarkdownHref,
    pathExists,
    isPathWithinTrustedRoots,
    ensureAssetAccess,
  ]);

  return {
    assetSrc,
    isLocal: isLocalCandidate,
    isAssetUrl: assetPath !== null,
  };
}

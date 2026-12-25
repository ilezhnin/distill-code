import { type ComponentProps, memo } from "react";
import { imageFileName } from "@/features/chat/lib/localImageLinks";
import { MarkdownLink } from "@/shared/ui/ai-elements/message";
import { ClickableImage } from "./ClickableImage";
import { useLocalImageAssetSrc } from "./useLocalImageAssetSrc";

/**
 * Renders a Markdown image whose `src` points at a local file in the chat's
 * folders by routing it through the Tauri `asset:` scheme (the same
 * mechanism avatars/artifacts use), so `![alt](./photo.jpg)` renders inline
 * instead of a broken image. Scoped to the chat's folders via
 * `ArtifactPolicyContext`; a local file outside them, or one that is not
 * there, becomes a link that opens it. Remote http(s) images are left to the
 * (CSP-blocking) default renderer.
 *
 * Lives in `features/chat` (not `shared/ui`) because it depends on the chat
 * artifact-policy machinery; it is injected into the shared `MessageResponse`
 * via the `imageRenderer` prop so `shared/ui` stays free of chat-feature
 * imports.
 */
export const MarkdownImage = memo(
  ({
    src,
    alt,
    node: _node,
    ...rest
  }: ComponentProps<"img"> & { node?: unknown }) => {
    const rawSrc = typeof src === "string" ? src : "";
    const { assetSrc, isLocal, isAssetUrl } = useLocalImageAssetSrc(rawSrc);

    if (assetSrc) {
      return <ClickableImage src={assetSrc} alt={alt ?? ""} />;
    }

    // An asset URL that did not survive the check must not be handed to the
    // browser: the webview would fetch it happily and render the very file the
    // check rejected. Nothing is shown instead.
    if (isAssetUrl) {
      return null;
    }

    // The webview cannot load a file by its path. The link asks before opening
    // one outside the chat's folders and says when there is none.
    if (isLocal) {
      return (
        <MarkdownLink href={rawSrc}>
          {alt?.trim() || imageFileName(rawSrc)}
        </MarkdownLink>
      );
    }

    return <img src={src} alt={alt ?? ""} {...rest} />;
  },
);
MarkdownImage.displayName = "MarkdownImage";

import { memo, useMemo } from "react";
import {
  type ImageLinkTarget,
  imageLinkTargets,
} from "@/features/chat/lib/localImageLinks";
import { ClickableImage } from "./ClickableImage";
import { useLocalImageAssetSrc } from "./useLocalImageAssetSrc";

function LocalImageLinkPreview({ target }: { target: ImageLinkTarget }) {
  const { assetSrc } = useLocalImageAssetSrc(target.href);
  if (!assetSrc) return null;
  return (
    <figure className="flex min-w-0 max-w-xs flex-col gap-1">
      <ClickableImage src={assetSrc} alt={target.label} />
      {target.label ? (
        <figcaption className="truncate text-xs text-muted-foreground">
          {target.label}
        </figcaption>
      ) : null}
    </figure>
  );
}

/**
 * Previews of the local images a reply links to, shown under its text so a
 * screenshot an agent reports can be seen without leaving the chat. A link
 * whose image is missing or outside the chat's folders shows no preview; the
 * link itself still opens the file.
 */
export const LocalImageLinkPreviews = memo(({ text }: { text: string }) => {
  const targets = useMemo(() => imageLinkTargets(text), [text]);
  if (targets.length === 0) return null;
  return (
    <div className="mt-3 flex flex-wrap items-start gap-3 empty:hidden">
      {targets.map((target) => (
        <LocalImageLinkPreview key={target.href} target={target} />
      ))}
    </div>
  );
});
LocalImageLinkPreviews.displayName = "LocalImageLinkPreviews";

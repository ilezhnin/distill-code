import {
  fileUrlToPath,
  getPathBasename,
  toIdentityKey,
} from "@/shared/lib/pathIdentity";

export const IMAGE_EXTENSION_RE = /\.(png|jpe?g|gif|webp|bmp|svg|avif|ico)$/i;

export interface ImageLinkTarget {
  /** The link destination as written, resolved later against the chat. */
  href: string;
  /** The link text, used as the preview's caption and alt text. */
  label: string;
}

const FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})/;
const INLINE_CODE_RE = /(`+)[\s\S]*?\1/g;
// `[label](destination "title")` and `![alt](destination)`. The destination is
// either `<...>` or a run without spaces that may hold balanced parentheses.
const INLINE_LINK_RE =
  /(!?)\[((?:[^[\]\\]|\\.)*)\]\(\s*(<[^<>\n]*>|[^\s()<>]+(?:\([^\s()]*\)[^\s()<>]*)*)(?:\s+(?:"[^"\n]*"|'[^'\n]*'|\([^()\n]*\)))?\s*\)/g;

/** Prose of `text` without fenced code blocks and inline code spans. */
function proseOf(text: string): string {
  const lines: string[] = [];
  let fence: string | null = null;
  for (const line of text.split("\n")) {
    const opening = FENCE_OPEN_RE.exec(line)?.[1];
    if (fence) {
      if (
        opening &&
        opening[0] === fence[0] &&
        opening.length >= fence.length &&
        line.trim() === opening
      ) {
        fence = null;
      }
      continue;
    }
    if (opening) {
      fence = opening;
      continue;
    }
    lines.push(line.replace(INLINE_CODE_RE, ""));
  }
  return lines.join("\n");
}

function destinationOf(raw: string): string {
  return raw.startsWith("<") ? raw.slice(1, -1).trim() : raw;
}

function namesImageFile(destination: string): boolean {
  const path = destination.split("#")[0].split("?")[0];
  return IMAGE_EXTENSION_RE.test(path);
}

/** The path a destination names, whether written as a path or a file URL. */
function pathOf(destination: string): string {
  const fromUrl = fileUrlToPath(destination);
  if (fromUrl !== null) return fromUrl;
  try {
    return decodeURIComponent(destination);
  } catch {
    return destination;
  }
}

/** The file name in an image's destination, for one that has no alt text. */
export function imageFileName(destination: string): string {
  return getPathBasename(pathOf(destination));
}

function captionOf(label: string): string {
  return label.replace(/\\(.)/g, "$1").replace(/[*_`]/g, "").trim();
}

/**
 * The image files a reply links to rather than embeds: `[Volley](shots/a.png)`.
 *
 * Agents report screenshots as links, and a link to a picture means a trip to
 * another window to see it. The chat shows these as previews under the reply.
 * An image the reply already embeds with `![..](..)` is left out, however each
 * of the two spells its path, and so is anything inside code. Each file is
 * listed once, in reading order. Whether it may be shown is the caller's check.
 */
export function imageLinkTargets(text: string): ImageLinkTarget[] {
  if (!text.includes("](")) return [];
  const prose = proseOf(text);
  const embedded = new Set<string>();
  const linked: ImageLinkTarget[] = [];
  for (const match of prose.matchAll(INLINE_LINK_RE)) {
    const destination = destinationOf(match[3]);
    if (!destination || !namesImageFile(destination)) continue;
    if (match[1] === "!") {
      embedded.add(toIdentityKey(pathOf(destination)));
      continue;
    }
    linked.push({ href: destination, label: captionOf(match[2]) });
  }
  const seen = new Set<string>();
  return linked.filter((target) => {
    const file = toIdentityKey(pathOf(target.href));
    if (embedded.has(file) || seen.has(file)) return false;
    seen.add(file);
    return true;
  });
}

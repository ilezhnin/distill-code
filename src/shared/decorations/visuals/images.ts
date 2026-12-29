import { toast } from "sonner";
import { i18n } from "@/shared/i18n";
import { sameKey, type Key } from "../contract";
import { readDecorationResource } from "../ipc";
import { type ActiveDecoration, getDecorationState } from "../store";
import { releaseMipmaps } from "./paint";

export function current() {
  const { active, sequence } = getDecorationState();
  if (
    !active ||
    !sequence ||
    (active.nextChangeMs !== null && active.nextChangeMs <= Date.now())
  )
    return null;
  return active;
}

// One window, one decode at a time. The admitted set already fits the
// pixel budget. Cancel by ticket, including clear then reselect of a key.
export class Images {
  readonly ready = new Map<string, ImageBitmap>();
  private wanted = new Map<string, object>();
  private failed = new Set<string>();
  private key?: Key;
  private pack?: ActiveDecoration["pack"];
  private decoding = false;
  private eviction?: number;

  constructor(private invalidate: () => void) {}

  pause() {
    if (this.eviction !== undefined) this.evictUnused();
    this.wanted.clear();
  }

  clear() {
    this.key = undefined;
    this.pack = undefined;
    this.failed.clear();
    this.wanted.clear();
    this.evictUnused();
  }

  private evictUnused = () => {
    window.clearTimeout(this.eviction);
    this.eviction = undefined;
    for (const [id, bitmap] of this.ready) {
      if (this.wanted.has(id)) continue;
      this.ready.delete(id);
      releaseMipmaps(bitmap);
      bitmap.close();
    }
  };

  update(active: ActiveDecoration, ids: Set<string>) {
    if (this.pack !== active.pack) {
      this.clear();
      this.pack = active.pack;
    }
    if (!this.key || !sameKey(active.key, this.key)) {
      this.key = active.key;
      this.wanted.clear();
      this.failed.clear();
    }
    for (const id of this.wanted.keys())
      if (!ids.has(id)) this.wanted.delete(id);
    for (const id of ids) {
      if (!this.wanted.has(id)) this.wanted.set(id, {});
    }
    // A route entrance can temporarily hide the only consumer of an atlas.
    // Bridge that gap, but free all spare pixels before any new allocation.
    if (
      this.ready.size > ids.size &&
      Array.from(ids).every((id) => this.ready.has(id))
    )
      this.eviction ??= window.setTimeout(this.evictUnused, 500);
    else this.evictUnused();
    this.next();
  }

  private next() {
    const active = current();
    if (
      this.decoding ||
      !this.key ||
      !active?.controls.intensity ||
      !sameKey(this.key, active.key)
    )
      return;
    for (const [id, ticket] of this.wanted) {
      if (this.ready.has(id) || this.failed.has(id)) continue;
      this.decoding = true;
      void this.load(this.key, id, ticket);
      return;
    }
  }

  private async load(key: Key, id: string, ticket: object) {
    // On a later sequence revalidate the full key and live demand. A
    // controls-only snapshot can still authorize this exact read.
    const authorized = () => {
      const active = current();
      return active?.controls.intensity &&
        sameKey(key, active.key) &&
        this.wanted.get(id) === ticket
        ? active
        : null;
    };
    let bitmap: ImageBitmap | undefined;
    try {
      const bytes = await readDecorationResource(key, "image", id);
      if (!authorized()) return;
      bitmap = await createImageBitmap(
        new Blob([bytes], { type: "image/png" }),
      );
      const active = authorized();
      if (!active) return;
      const image = active.pack.images.find((entry) => entry.id === id);
      if (image?.width !== bitmap.width || image.height !== bitmap.height)
        throw new Error("Invalid image dimensions");
      this.ready.set(id, bitmap);
      bitmap = undefined;
      this.invalidate();
    } catch {
      if (authorized()) {
        if (!this.failed.size)
          toast.error(i18n.t("plugins:decoration.unavailable"), {
            id: "decoration-load-error",
          });
        this.failed.add(id);
        console.error(
          "Decoration image could not be loaded. Its layers were omitted.",
        );
        this.invalidate();
      }
    } finally {
      bitmap?.close();
      this.decoding = false;
      this.next();
    }
  }
}

import { invoke } from "@tauri-apps/api/core";
import {
  decorationError,
  resourceRequest,
  sameKey,
  type Key,
  type ResourceKind,
} from "./contract";
import {
  getDecorationState,
  subscribeDecorationState,
  type ActiveDecoration,
} from "./store";

function permitted(
  active: ActiveDecoration | null,
  key: Key,
  kind: ResourceKind,
  id: string,
) {
  if (
    !active ||
    !sameKey(active.key, key) ||
    (active.nextChangeMs !== null && active.nextChangeMs <= Date.now())
  )
    return false;
  if (kind === "image")
    return active.pack.images.some((image) => image.id === id);
  return (
    active.controls.soundEnabled &&
    active.controls.volume > 0 &&
    active.pack.completion?.cues.includes(id)
  );
}

// Native verifies the original file, hashes and full stream. Check the IPC
// type, size and declared format again before handing it to a decoder.
function validBytes(
  active: ActiveDecoration,
  kind: ResourceKind,
  id: string,
  bytes: unknown,
): bytes is ArrayBuffer {
  if (!(bytes instanceof ArrayBuffer)) return false;
  const view = new DataView(bytes);
  const length = bytes.byteLength;
  if (kind === "image") {
    const image = active.pack.images.find((image) => image.id === id);
    return (
      !!image &&
      length >= 57 &&
      length <= 8 * 1024 * 1024 &&
      view.getUint32(0) === 0x89504e47 &&
      view.getUint32(4) === 0x0d0a1a0a &&
      view.getUint32(8) === 13 &&
      view.getUint32(12) === 0x49484452 &&
      view.getUint32(16) === image.width &&
      view.getUint32(20) === image.height &&
      view.getUint8(24) === 8 &&
      [2, 6].includes(view.getUint8(25)) &&
      view.getUint16(26) === 0 &&
      view.getUint8(28) === 0 &&
      view.getUint32(length - 8) === 0x49454e44
    );
  }
  return (
    length > 44 &&
    length <= 44 + 5 * 192000 &&
    length % 4 === 0 &&
    view.getUint32(0) === 0x52494646 &&
    view.getUint32(4, true) === length - 8 &&
    view.getUint32(8) === 0x57415645 &&
    view.getUint32(12) === 0x666d7420 &&
    view.getUint32(16, true) === 16 &&
    view.getUint16(20, true) === 1 &&
    view.getUint16(22, true) === 2 &&
    view.getUint32(24, true) === 48000 &&
    view.getUint32(28, true) === 192000 &&
    view.getUint16(32, true) === 4 &&
    view.getUint16(34, true) === 16 &&
    view.getUint32(36) === 0x64617461 &&
    view.getUint32(40, true) === length - 44
  );
}

export async function readDecorationResource(
  key: Key,
  kind: ResourceKind,
  id: string,
): Promise<ArrayBuffer> {
  const request = resourceRequest.safeParse({ key, kind, id });
  if (!request.success) throw new Error("Invalid decoration request");
  const { active } = getDecorationState();
  if (!active || !permitted(active, request.data.key, kind, id))
    throw new Error("Decoration resource denied");
  // A revoke followed by a fresh snapshot can yield the original key again.
  // Once invalidated, this particular read must never become usable again.
  let stale = false;
  const recheck = () => {
    const current = getDecorationState().active;
    if (
      current?.pack !== active.pack ||
      !permitted(current, request.data.key, kind, id)
    )
      stale = true;
  };
  const release = subscribeDecorationState(recheck);
  try {
    const bytes = await invoke<unknown>(
      "plugin_decoration_resource",
      request.data,
    ).catch((e) => {
      const error = decorationError.safeParse(e);
      throw new Error(
        error.success ? error.data.code : "Decoration resource unavailable",
      );
    });
    recheck();
    if (stale) throw new Error("Stale decoration resource");
    if (!validBytes(active, kind, id, bytes))
      throw new Error("Invalid decoration resource");
    return bytes;
  } finally {
    release();
  }
}

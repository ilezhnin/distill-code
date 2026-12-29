import { memo, type ReactNode, useLayoutEffect, useRef } from "react";
import type { DrawingSlot } from "../contract";
import { useDecorationState } from "../store";
import { watchCard } from "./card";
import { player } from "./player";
import "./visuals.css";

export type DecorationShellView = "home" | "page" | "chat";

export function DecorationVisualRuntime({ children }: { children: ReactNode }) {
  useLayoutEffect(() => player.start(), []);
  return children;
}

function Surface({
  slot,
  view,
}: {
  slot: DrawingSlot | "scene";
  view?: DecorationShellView;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    if (ref.current) return player.attach(ref.current, slot, view);
  }, [slot, view]);
  return (
    // biome-ignore lint/a11y/noAriaHiddenOnFocusable: inert drawing with no focusable content or tab stop
    <canvas
      aria-hidden="true"
      inert
      draggable={false}
      ref={ref}
      data-decoration-slot={slot}
    />
  );
}

export const DecorationAtmosphere = memo(function DecorationAtmosphere({
  view,
  sidebarVisible = true,
}: {
  view: DecorationShellView;
  sidebarVisible?: boolean;
}) {
  const { active } = useDecorationState();
  if (!active?.controls.intensity || !active.controls.atmosphere) return null;
  const has = (slot: DrawingSlot) =>
    active.pack.slots.some((entry) => entry.slot === slot);
  return (
    <span
      className="decoration-shell"
      aria-hidden="true"
      inert
      data-view={view}
      data-sidebar={sidebarVisible}
    >
      {view === "home" && has("shell-background") && (
        <span className="decoration-home-space" />
      )}
      {has("shell-background") && (
        <Surface slot="shell-background" view={view} />
      )}
      {view === "home" && has("shell-left") && (
        <Surface slot="shell-left" view={view} />
      )}
      {view === "home" && has("shell-right") && (
        <Surface slot="shell-right" view={view} />
      )}
      {view === "chat" && sidebarVisible && has("shell-corner") && (
        <Surface slot="shell-corner" view={view} />
      )}
    </span>
  );
});

export const DecorationChatAtmosphere = memo(function DecorationChatAtmosphere({
  open,
}: {
  open: boolean;
}) {
  const { active } = useDecorationState();
  if (!open || !active?.controls.intensity || !active.controls.atmosphere)
    return null;
  const slots = (
    ["chat-background", "chat-left", "chat-right"] as const
  ).filter((slot) => active.pack.slots.some((entry) => entry.slot === slot));
  if (!slots.length) return null;
  return (
    <span className="decoration-chat-stage" aria-hidden="true" inert>
      {slots.map((slot) => (
        <Surface key={slot} slot={slot} />
      ))}
    </span>
  );
});

export const DecorationOrnament = memo(function DecorationOrnament({
  slot,
}: {
  slot: "sidebar-rim" | "chat-rim" | "chat-hang" | "composer" | "avatar";
}) {
  const { active } = useDecorationState();
  if (!active?.controls.intensity) return null;
  const { controls, pack } = active;
  const has = (name: DrawingSlot) =>
    (name === "avatar"
      ? controls.avatarDecoration
      : controls.surfaceDecoration) &&
    pack.slots.some((entry) => entry.slot === name);
  if (slot !== "composer") return has(slot) ? <Surface slot={slot} /> : null;
  const scenes = controls.rareScenes && pack.scenes.length > 0;
  if (!has(slot) && !has("composer-hang") && !scenes) return null;
  return (
    <span className="decoration-ledge" aria-hidden="true" inert>
      {has("composer-hang") && <Surface slot="composer-hang" />}
      {has(slot) && <Surface slot="composer" />}
      {scenes && <Surface slot="scene" />}
    </span>
  );
});

// The toast can live outside the shell's React tree.
export function DecorationToastOrnament() {
  const { active, resuming } = useDecorationState();
  const ref = useRef<HTMLSpanElement>(null);
  const slots =
    active?.controls.surfaceDecoration && active.controls.intensity
      ? active.pack.slots
      : [];
  const card = !resuming && slots.find((entry) => entry.slot === "toast-card");
  useLayoutEffect(() => player.start(), []);
  useLayoutEffect(() => {
    if (ref.current && card) return watchCard(ref.current, card);
  }, [card]);
  return (
    <>
      {card && (
        <span
          aria-hidden="true"
          inert
          draggable={false}
          ref={ref}
          data-decoration-slot="toast-card"
        />
      )}
      {slots.some((entry) => entry.slot === "toast-rim") && (
        <Surface slot="toast-rim" />
      )}
      {slots.some((entry) => entry.slot === "toast-emblem") && (
        <Surface slot="toast-emblem" />
      )}
    </>
  );
}

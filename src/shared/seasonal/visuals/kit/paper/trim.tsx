import type { CSSProperties, ReactNode } from "react";
import { cn } from "@/shared/lib/cn";
import { Cast, Paper, Sheet } from "./material";
import { cut, polygon } from "./scissors";

export interface TrimProps {
  /** The class of the occasion that sets the colours of its paper. */
  readonly className?: string;
  readonly children?: ReactNode;
}

function Trim({
  className,
  part,
  style,
  children,
}: TrimProps & { part: string; style?: Record<string, string> }) {
  return (
    <span className={cn("kit-trim", className)}>
      <span className={part} style={style as CSSProperties}>
        {children}
      </span>
    </span>
  );
}

export interface RimProps extends TrimProps {
  /** The tone of a thin layer along the whole edge, such as snow or moss. */
  readonly run?: string;
}

/**
 * Trim that stands on an edge: the slots sidebar-rim, chat-rim, composer and
 * toast-rim. Its children are a heavy Stand on the left and a light one on the
 * right. The rest between them is part of the picture.
 */
export function Rim({ className, run, children }: RimProps) {
  return (
    <Trim className={className} part="kit-rim">
      {run && (
        <span
          className="kit-run"
          style={{ "--tone": `var(--tone-${run}-lit, #f0f)` } as CSSProperties}
        />
      )}
      {children}
    </Trim>
  );
}

export interface StandProps {
  /** From the left end of the edge, or up to its right end. On the chat's rim the
   * right one ends before the place of the toasts. */
  readonly side?: "left" | "right";
  readonly width: number;
  /** What lives on it, in the same coordinates: Flame, Firelight, Smoke. It lies over
   * the drawing. */
  readonly life?: ReactNode;
  /** Elements of a Paper. x starts at 0 and y 0 is the edge: a foot goes 1 px
   * below it, and trim rises to -18, on the composer to -25. */
  readonly children: ReactNode;
}

/** One group of trim. The left one of the composer is a component of your own,
 * because a scene draws it once more in front of its puppets. */
export function Stand({ side = "left", width, life, children }: StandProps) {
  const place = side === "left" ? "kit-stand" : "kit-stand kit-answer";
  return (
    <>
      <Paper className={place} viewBox={`0 -18 ${width} 19`}>
        {children}
      </Paper>
      {life && (
        <span className={cn(place, "kit-life")} style={{ width }}>
          {life}
        </span>
      )}
    </>
  );
}

/** What hangs from the chat panel's edge, for the slot chat-hang: Papers and
 * Hangings. Their 0 0 is the left end of the edge, and there are 16 px below it. */
export function Hang({ className, children }: TrimProps) {
  return (
    <Trim className={className} part="kit-hang">
      {children}
    </Trim>
  );
}

export interface ToastTintProps {
  readonly className?: string;
  /** The colour on the emblem's side of the card and the lit line on its border.
   * Both die away towards the buttons. */
  readonly tint: string;
  readonly line: string;
}

/** The toast's card, for the slot toast-card. */
export function ToastTint({ className, tint, line }: ToastTintProps) {
  return (
    <Trim
      className={className}
      part="kit-tint"
      style={{ "--tint": tint, "--line": line }}
    >
      <span className="kit-tint-line" />
    </Trim>
  );
}

/** The occasion's focal object as a paper pin of 28 by 28, for toast-emblem. It
 * swings once around its pin at the top when the toast arrives. */
export function Emblem({ className, children }: TrimProps) {
  return (
    <Trim className={className} part="kit-emblem">
      <Paper viewBox="0 0 28 28">{children}</Paper>
    </Trim>
  );
}

const square = polygon([
  [-1, -1],
  [37, -1],
  [37, 37],
  [-1, 37],
]);
const opening = polygon(
  [
    [2.2, 2.2],
    [33.8, 2.2],
    [33.8, 33.8],
    [2.2, 33.8],
  ],
  10.8,
);
const mat = cut(square, opening);

export interface MatProps extends TrimProps {
  readonly tone: string;
}

/** The passe-partout of an avatar, for the slot avatar. It is drawn on a square of
 * 36 and scales. Children stand in its corners, clear of the 22 in the middle. */
export function Mat({ className, tone, children }: MatProps) {
  return (
    <Trim className={className} part="kit-mat">
      <Paper viewBox="0 0 36 36">
        <Cast step={2}>
          <Sheet tone={tone} d={mat} />
        </Cast>
        {children}
      </Paper>
    </Trim>
  );
}

export interface SidebarCornerProps extends TrimProps {
  /** Room in px for the drawing with all its motion, from the window's bottom up. */
  readonly height?: number;
}

/** Quiet art in the window's own corner under the sidebar. It shows while a chat
 * covers the rest of the shell, so draw it for the placement "shell" only. When the
 * sidebar is too long to leave room for all of it, it is gone. */
export function SidebarCorner({
  className,
  height = 150,
  children,
}: SidebarCornerProps) {
  return (
    <span
      className={cn("kit-corner", className)}
      style={{ "--kit-height": `${height}px` } as CSSProperties}
    >
      <span className="kit-corner-spare">
        <span className="kit-corner-piece">{children}</span>
      </span>
    </span>
  );
}

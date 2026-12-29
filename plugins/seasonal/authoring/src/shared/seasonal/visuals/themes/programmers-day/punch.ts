// Punched cards with real codes in their holes, in Hollerith code. The tape is in
// ribbon.ts.
import { type Point, polygon } from "../../kit";

const ROWS = 12;

/** The rows that a column of a card is punched in, from the top: 12, 11, 0 to 9. */
function column(letter: string): readonly number[] {
  if (letter === " ") return [];
  if (/\d/.test(letter)) return [Number(letter) + 2];
  const place = letter.charCodeAt(0) - 65;
  if (place < 9) return [0, place + 3];
  if (place < 18) return [1, place - 9 + 3];
  return [2, place - 18 + 4];
}

export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export const rect = ({ x, y, width, height }: Box, round = 0): string =>
  polygon(
    [
      [x, y],
      [x + width, y],
      [x + width, y + height],
      [x, y + height],
    ],
    round,
  );

/** The holes of a card that says `text`, inside a box, each `size` px. */
export function holes(
  text: string,
  { x, y, width, height }: Box,
  size: Point,
): string {
  const [across, down] = [width / text.length, height / ROWS];
  return [...text]
    .flatMap((letter, index) =>
      column(letter).map((row) =>
        rect({
          x: x + (index + 0.5) * across - size[0] / 2,
          y: y + (row + 0.5) * down - size[1] / 2,
          width: size[0],
          height: size[1],
        }),
      ),
    )
    .join("");
}

/** A card with the corner cut off that shows which way it goes into the reader. */
export const card = ({ x, y, width, height }: Box, corner: number): string =>
  polygon(
    [
      [x + corner, y, 0.6],
      [x + width, y],
      [x + width, y + height],
      [x, y + height],
      [x, y + corner, 0.6],
    ],
    Math.min(width, height) * 0.04,
  );

/** The same outline with every point moved to where `to` says. */
export const reshape = (
  d: string,
  to: (x: number, y: number) => Point,
): string =>
  d.replace(
    /(-?\d*\.?\d+)[\s,]*(-?\d*\.?\d+)/g,
    (_, x: string, y: string) =>
      ` ${to(Number(x), Number(y))
        .map((value) => Math.round(value * 100) / 100)
        .join(" ")}`,
  );

/** Turned around 0 0, clockwise in degrees. */
export function turned(d: string, degrees: number): string {
  const angle = (degrees * Math.PI) / 180;
  const [sin, cos] = [Math.sin(angle), Math.cos(angle)];
  return reshape(d, (x, y) => [x * cos - y * sin, x * sin + y * cos]);
}

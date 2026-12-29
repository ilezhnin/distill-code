import { star } from "../../kit";

/** A star as the eye sees it: four long rays and four short ones behind them. */
export const shine = (x: number, y: number, r: number, turn: number) => ({
  behind: star({ x, y, r: r * 0.52, points: 4, inner: 0.42, turn: turn + 45 }),
  front: star({ x, y, r, points: 4, inner: 0.27, turn }),
});

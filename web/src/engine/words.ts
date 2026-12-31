// The words Tudumm uses for a trade. Stored values stay LONG and SHORT; people read Pick, Drop and Safe.
import type { Direction } from "./types";

export const sideWord = (d: Direction): "Pick" | "Drop" => (d === "LONG" ? "Pick" : "Drop");
/** With the everyday meaning, for the first place someone meets the word. */
export const sideFull = (d: Direction): string => (d === "LONG" ? "Pick (buy)" : "Drop (sell)");
export const SAFE = "Safe (stop-loss)";
/** "Safe" on its own could read as "no risk", so every page that shows the prices can say what each one means. */
export const MEANING = "Pick means buy, Drop means sell. Safe is the stop-loss: the price to get out at if the idea is wrong. It limits a loss; it doesn't rule one out.";

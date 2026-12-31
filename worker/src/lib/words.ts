// The words people read. Stored values stay LONG and SHORT. Same words as web/src/engine/words.ts.
export const sideWord = (d: string | null | undefined): string => (d === "SHORT" ? "Drop" : "Pick");
export const sideFull = (d: string | null | undefined): string => (d === "SHORT" ? "Drop (sell)" : "Pick (buy)");
export const SAFE = "Safe (stop-loss)";

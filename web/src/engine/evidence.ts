import type { LayerId } from "./types";

export function layerTone(v: number | null): { label: string; cls: string } {
  if (v === null) return { label: "Not applicable", cls: "na" };
  if (v >= 50) return { label: "Strongly agrees", cls: "agree" };
  if (v >= 15) return { label: "Agrees", cls: "agree" };
  if (v > -15) return { label: "Neutral", cls: "neutral" };
  return { label: "Disagrees", cls: "disagree" };
}

export const LAYER_QUESTION: Record<LayerId, string> = {
  price: "What is the chart saying?",
  flow: "Who is actually buying and selling?",
  derivatives: "How are options and futures traders positioned?",
  fundamentals: "Is the underlying worth more or less?",
  context: "What could move it from outside?",
};

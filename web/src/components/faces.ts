// The bull, neutral and bear marks, shared by the cards, the chart and the link pictures.
import type { Side } from "../engine/mood";

/* Straight-edged plates on a 48 by 48 grid, one colour. The gaps between plates are about 3 units, so they
   stay a full pixel wide at 16 px. Each mark has its own outline: horns, a level bar, a broad head. */
export const FACE: Record<Side, string> = {
  // horns; head and ears
  bull: "M6 3L2 10L4 17L14 21L24 17L34 21L44 17L46 10L42 3L40 10L31 14H17L8 10ZM24 20.500L34 24.500L45 22L40 30L33 31L30 41L27 45H21L18 41L15 31L8 30L3 22L14 24.500Z",
  // up and down in equal measure, held apart by a level bar
  neutral: "M24 4L39 18H9ZM3 21H45V27H3ZM9 30H39L24 44Z",
  // ears, brow and jaw; muzzle
  bear: "M5 11L8 5H14L18 9H30L34 5H40L43 11L41 17L46 30L40 34L37 41L32 27L24 22L16 27L11 41L8 34L2 30L7 17ZM24 26L29 29L33 41L28 45H20L15 41L19 29Z",
};

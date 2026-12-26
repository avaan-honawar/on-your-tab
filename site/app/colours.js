// The same colours as the stylesheet, for the 3D scenes. One set for light sections and
// one for the dark one. Both were checked for colour-blind readers.

import { paint } from "../meter/src/panel.js";

const DAY = { ink: "#14181f", blue: "#2f6bff", teal: "#0f9a85", violet: "#7c5ce6", orange: "#ee5a33", pink: "#d6458f", soft: "#9aa0a8" };
const NIGHT = { ink: "#e6e8ec", blue: "#4c84ff", teal: "#1fa68e", violet: "#9076f0", orange: "#ea6640", pink: "#e0569b", soft: "#7d838c" };

/** The colour of each agent on a bill, by its key. Agents keep the meter's own colours. */
export function coloursOf(lines, night = false) {
  const set = night ? NIGHT : DAY;
  return new Map([...paint(lines)].map(([key, value]) => [key, set[value.slice(6, -1)] || set.soft]));
}
export const day = DAY;
export const nightly = NIGHT;

// Starts each part of the page. One part failing must not stop the others.

import { BASE } from "./page.js";

const recorded = fetch(`${BASE}demo/run.json`).then((response) => response.json());

async function part(name, start) {
  try { return await start(); } catch (error) { console.error(`On Your Tab: the ${name} could not start`, error); return null; }
}

// The bar at the top turns dark over the dark section, and the page's own meter shows
// once the visitor has reached the parts that can cost something.
const night = document.getElementById("meter");
const place = () => {
  const box = night.getBoundingClientRect();
  document.body.classList.toggle("on-night", box.top < 28 && box.bottom > 28);
  if (box.bottom < innerHeight * 1.2) document.body.classList.add("metered");
};
addEventListener("scroll", place, { passive: true });
addEventListener("onyourtab", ({ detail }) => { if (detail.kind === "start" || detail.kind === "unpriced") document.body.classList.add("metered"); });
place();

const receipt = part("receipt", async () => (await import("./receipt.js")).startReceipt({ recorded: await recorded }));
part("simulation", async () => (await import("./hero.js")).startHero({ recorded: await recorded, onRun: async (run) => (await receipt)?.(run) }));
part("price check", async () => (await import("./check.js")).startCheck());
part("price list", async () => (await import("./list.js")).startList());
part("assistant", async () => (await import("./assistant.js")).startAssistant());

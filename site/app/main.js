// Starts each part of the page. One part failing must not stop the others.

import { BASE } from "./page.js";

const recorded = fetch(`${BASE}demo/run.json`).then((response) => response.json());

async function part(name, start) {
  try { await start(); } catch (error) { console.error(`On Your Tab: the ${name} could not start`, error); }
}

await Promise.all([
  part("simulation", async () => (await import("./hero.js")).startHero({ recorded: await recorded })),
]);

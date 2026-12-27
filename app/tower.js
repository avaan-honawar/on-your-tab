// What this page's own chat costs, as it happens. One tower is one question and one plate
// is one call to the model, as thick as it cost. Older questions step back.

import { CENT, formatMoney } from "../lib/money.js";
import { coloursOf } from "./colours.js";
import { calm, makeStage, pointerOver, runner, towards } from "./stage.js";

const TURN = -0.62;
const LENS = 0.34;
const SIZE = 1.5;
const TALL = 2.5; // height of the dearest tower in view
const KEEP = 4; // the fourth is on its way out
const GAP = 0.016;

export function startTower(meter) {
  const root = document.getElementById("assistant-tower");
  const [total, words] = [root.querySelector("b"), root.querySelector("span")];
  const canvas = root.querySelector("canvas");
  const stage = makeStage(canvas);
  const view = { x: 0, y: 0 };
  let towers = []; // newest first
  let scale = TALL / 0.15; // height of one cent
  const wake = runner(root, frame);
  const pointer = pointerOver(root.closest("section"), wake);
  stage.onRestore = wake;

  function fresh() {
    const tag = document.createElement("i");
    tag.setAttribute("aria-hidden", "true");
    root.append(tag);
    towers = [{ plates: [], counted: new Map(), at: -0.6, tag }, ...towers];
    for (const { tag: old } of towers.splice(KEEP)) old.remove();
  }

  meter.on(({ kind }) => {
    if (kind === "question") fresh();
    if (!["question", "settle", "stop"].includes(kind)) return;
    const receipt = meter.receipt();
    if (!receipt) return;
    if (!towers.length) fresh();
    const [tower] = towers;
    const lines = receipt.lines.map((line) => ({ ...line, key: `${line.site} ${line.agent}` }));
    const colours = coloursOf(lines);
    for (const { key, cents } of lines) {
      const more = cents - (tower.counted.get(key) || 0);
      if (more > 1e-9) tower.plates.push({ key, cents: more, shown: 0, drop: 1.5 });
      tower.counted.set(key, cents);
    }
    for (const plate of tower.plates) plate.colour = colours.get(plate.key);
    total.textContent = tower.tag.textContent = formatMoney(receipt.spent_cents * CENT);
    const calls = `${receipt.calls} ${receipt.calls === 1 ? "call" : "calls"} to the model for this question`;
    words.textContent = receipt.calls ? `${calls}${receipt.simulated ? ", simulated" : ""}${receipt.stopped ? ", stopped at your limit" : ""}.` : "Agents are starting.";
    wake();
  });

  function frame(seconds) {
    stage.resize();
    if (!stage.width) return false;
    let moving = false;
    const move = (thing, key, to, rate) => { const next = calm() ? to : towards(thing[key], to, seconds, rate); if (next !== thing[key]) moving = true; thing[key] = next; return next; };
    const sums = towers.map(({ plates }) => plates.reduce((sum, { cents }) => sum + cents, 0));
    const goal = TALL / Math.max(0.12, ...sums);
    scale = calm() ? goal : towards(scale, goal, seconds, 4);
    if (Math.abs(scale - goal) > 1e-3) moving = true;
    const slabs = [];
    const shadows = [];
    towers.forEach((tower, i) => {
      const at = move(tower, "at", i, 4.5);
      const [x, z] = [1.2 - at * 1.7, -Math.max(0, at) * 1.4];
      const alpha = Math.min(1, Math.max(0, 3 - at));
      tower.place = { x, z };
      tower.tag.style.opacity = tower.plates.length ? Math.min(alpha, Math.max(0, at - 0.4) * 2).toFixed(2) : 0;
      if (alpha < 0.02) return;
      let y = 0;
      for (const plate of tower.plates) {
        const h = Math.max(plate.cents * scale, 0.03);
        const drop = move(plate, "drop", 0, 7);
        slabs.push({ x, z, y: y + drop, w: SIZE, d: SIZE, h: Math.max(h - GAP, 0.014), r: SIZE * 0.19, turn: TURN, colour: plate.colour || "#9aa0a8", alpha, glow: drop * 0.4, below: y > 0 ? 1 : 0.6, above: 1 });
        y += h;
      }
      tower.place.y = y;
      if (tower.plates.length) shadows.push({ x, z, w: SIZE, d: SIZE, h: y, turn: TURN, strength: Math.min(1, 0.4 + y) * alpha });
    });
    // Before the first question: where the plates will land.
    if (!towers.some(({ plates }) => plates.length)) slabs.push({ x: 1.2, y: 0, w: SIZE, d: SIZE, h: 0.5, r: SIZE * 0.19, turn: TURN, colour: "#9aa0a8", kind: 1, alpha: 0.9 });
    move(view, "x", pointer.x, 4);
    move(view, "y", pointer.y, 4);
    const seen = 4.4;
    stage.look({ turn: view.x * 0.1, tilt: 0.24 + view.y * 0.04, distance: seen / 2 / Math.tan(LENS / 2), at: [stage.width / stage.height > 1.35 ? 0.15 : -0.25, seen / 2 - 0.95, 0], lens: LENS });
    stage.draw({ slabs, shadows, reach: 9, mirror: 0.07 });
    for (const { tag, place } of towers) {
      if (!place?.y) continue;
      const [left, top] = stage.project([place.x, place.y, place.z]);
      tag.style.transform = `translate(${(left + canvas.offsetLeft).toFixed(1)}px, ${(top - 26).toFixed(1)}px) translate(-50%, -100%)`;
    }
    return moving;
  }
  wake();
}

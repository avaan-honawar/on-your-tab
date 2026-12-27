// The receipt section. The stack from the simulation comes apart as the page scrolls:
// first one pile in the order of the calls, then one pile for each agent, with its bill.

import { CENT, formatLimit, formatMoney } from "../lib/money.js";
import { niceName } from "../meter/src/meter.js";
import { copyText } from "./badge.js";
import { coloursOf } from "./colours.js";
import { calm, makeStage, pointerOver, runner, towards } from "./stage.js";

const TURN = -0.62;
const LENS = 0.36;
const GAP = 0.014;
const APART = 0.62;

const smooth = (from, to, at) => { const t = Math.min(1, Math.max(0, (at - from) / (to - from))); return t * t * (3 - 2 * t); };

export function startReceipt({ recorded }) {
  const pin = document.querySelector(".meter-pin");
  const list = document.getElementById("meter-layers");
  const words = pin.querySelector(".meter-words");
  const phone = matchMedia("(max-width: 860px)"); // the width at which style.css puts the words above the stack
  const stage = makeStage(pin.querySelector("canvas"));
  let plates = [];
  let groups = [];
  let height = 3; // of the closed pile
  let progress = 0;
  let view = { x: 0, y: 0 };
  const wake = runner(pin, frame);
  const pointer = pointerOver(pin, wake);
  stage.onRestore = wake;
  addEventListener("scroll", wake, { passive: true });

  /** Take a run: { limit, spent, steps: [[agent, cents]], lines }. */
  function show(run) {
    const lines = run.lines.map((line) => ({ ...line, key: line.agent }));
    const colours = coloursOf(lines, true);
    const unit = Math.min(0.62, 3.1 / run.spent);
    height = run.spent * unit;
    let closed = 0;
    let base = 0;
    groups = lines.map((line, i) => {
      const h = Math.max(line.cents * unit, 0.03);
      const group = { line, h, from: base + i * APART, filled: 0 };
      base += h;
      return group;
    });
    plates = run.steps.map(([agent, cents]) => {
      const h = Math.max(cents * unit, 0.012);
      const group = groups.find(({ line }) => line.agent === agent);
      const plate = { h, closed, open: group.from + group.filled, colour: colours.get(agent), order: groups.indexOf(group), foot: group.filled === 0 };
      closed += h;
      group.filled += h;
      return plate;
    });
    list.replaceChildren(...groups.map(({ line }) => {
      const item = document.createElement("li");
      item.style.setProperty("--c", colours.get(line.key));
      const title = document.createElement("b");
      title.append(Object.assign(document.createElement("span"), { textContent: line.agent === "boat_trips" ? "Boat Trips" : niceName(line.agent) }), Object.assign(document.createElement("span"), { textContent: formatMoney(line.cents * CENT) }));
      const small = document.createElement("small");
      small.textContent = `${line.partner ? "Another site" : "This site"}, ${line.calls} ${line.calls === 1 ? "call" : "calls"}`;
      const tokens = document.createElement("small");
      tokens.textContent = `${line.input.toLocaleString("en-US")} tokens read, ${line.output.toLocaleString("en-US")} written`;
      item.append(title, small, tokens);
      if (line.stopped) { const em = document.createElement("em"); em.textContent = "Stopped at the limit"; const last = document.createElement("small"); last.append(em); item.append(last); }
      return item;
    }));
    document.getElementById("meter-source").textContent = `From the simulation above: ${formatMoney(run.spent * CENT)}${run.limit === null ? ", with no limit" : ` of a ${formatLimit(run.limit * CENT)} limit`}.`;
    wake();
  }

  function frame(seconds) {
    stage.resize();
    if (!stage.width) return false;
    const box = pin.parentElement.getBoundingClientRect();
    const target = calm() ? 1 : Math.min(1, Math.max(0, -box.top / Math.max(1, (box.height - pin.clientHeight) * 0.92)));
    progress = calm() ? 1 : towards(progress, target, seconds, 9);
    view.x = towards(view.x, pointer.x, seconds, 4);
    view.y = towards(view.y, pointer.y, seconds, 4);
    const narrow = stage.width < 700;
    const size = narrow ? 1.6 : 2.45;
    const slabs = [];
    const spread = (order) => smooth(0.12 + (groups.length - 1 - order) * 0.07, 0.52 + (groups.length - 1 - order) * 0.07, progress);
    let top = 0;
    for (const plate of plates) {
      const t = spread(plate.order);
      const y = plate.closed + (plate.open - plate.closed) * t;
      slabs.push({ y, w: size, d: size, h: Math.max(plate.h - GAP, 0.01), r: size * 0.19, turn: TURN - 0.35 * smooth(0, 1, progress), colour: plate.colour, below: plate.foot ? 1 - t : 1, above: 1 - t * 0.6 });
      top = Math.max(top, y + plate.h);
    }
    const whole = groups.length ? groups.at(-1).from + groups.at(-1).h : 3;
    const seen = Math.max(whole, 3.4) * 1.16 + (narrow ? 3.4 : 1.4);
    const distance = seen / 2 / Math.tan(LENS / 2);
    stage.look({ turn: view.x * 0.07, tilt: 0.17 + 0.1 * smooth(0, 1, progress) + view.y * 0.03, distance, at: [0, seen / 2 - (narrow ? 0.8 : 0.9), 0], lens: LENS, shift: [narrow ? -0.24 : 0.06, narrow ? -0.03 : 0] });
    stage.draw({ slabs, night: 1, mirror: 0.16 });

    const half = (size / 2 - size * 0.19) * 1.4 + size * 0.19;
    const x = stage.project([half, whole / 2, 0])[0] + (narrow ? 10 : 34);
    let floor = stage.height - 6; // the lowest line stays on the screen
    groups.forEach((group, i) => {
      const item = list.children[i];
      const t = spread(i);
      const [, y] = stage.project([0, group.from + group.h * (group.h > 1 ? 0.72 : 0.6), 0]);
      item.style.width = `${Math.round(Math.min(narrow ? Infinity : 280, stage.width - x - 20))}px`; // never past the edge
      const room = item.offsetHeight + (narrow ? 8 : 14);
      const place = Math.min(y - 8, floor - room); // labels never overlap, whatever the sums
      floor = place;
      item.style.transform = `translate(${x.toFixed(1)}px, ${(place + (1 - t) * 24).toFixed(1)}px)`;
      item.style.opacity = smooth(0.55, 1, t).toFixed(3);
    });
    // A short phone has no room for both, so the words leave as the receipt opens.
    const ceiling = Math.min(floor, stage.project([0, whole, 0])[1] - 6);
    const gone = phone.matches ? smooth(18, -6, ceiling - words.offsetTop - words.offsetHeight) * smooth(0.03, 0.17, progress) : 0;
    words.style.opacity = (1 - gone).toFixed(3);
    words.style.transform = `translateY(${(-28 * gone).toFixed(1)}px)`;
    return Math.abs(progress - target) > 1e-4 || view.x !== pointer.x || view.y !== pointer.y;
  }

  show({ limit: recorded.limited.limit, ...recorded.limited });
  document.getElementById("meter-copy").addEventListener("click", ({ currentTarget }) => copyText(currentTarget, document.getElementById("meter-line").textContent));
  return show;
}

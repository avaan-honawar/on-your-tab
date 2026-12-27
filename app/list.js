// The price list: every site that could be read, on one model.
//
// The picture is a histogram in 3D. One plate is one site, and a column holds the sites
// whose typical question costs about the same. The table below holds the same facts.

import { COMMON_MODEL } from "../lib/desk.js";
import { CENT, formatEstimate } from "../lib/money.js";
import { fillModels, shortModel } from "./check.js";
import { day } from "./colours.js";
import { page } from "./page.js";
import { calm, makeStage, pointerOver, runner, towards } from "./stage.js";

const COLUMNS = 34;
const COLUMNS_PHONE = 18; // fewer and taller, so that the picture fills a narrow screen
const PITCH = 0.3; // height of one site
const FIRST = 10;
const DATE = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

export async function startList() {
  const $ = (id) => document.getElementById(`prices-${id}`);
  const [search, model, table, caption, more, tip, axis, root] = ["search", "model", "table", "caption", "more", "tip", "axis", "stage"].map($);
  const body = table.tBodies[0];
  const stage = makeStage(root.querySelector("canvas"));
  fillModels(model, COMMON_MODEL);

  let sorted = []; // the sites with their prices, cheapest first
  let columns = COLUMNS;
  let plates = []; // one a site: { site, x, y, ... }
  let step = 0.1; // cents between two marks on the axis
  let width = 0.8; // cents across the picture
  let tallest = 10;
  let clock = 0;
  let started = false;
  let hot = null;
  let order = { by: "typical", down: false };
  let rows = FIRST;
  let sum = { date: "", listed: 0, model: "" };
  const view = { x: 0, y: 0 };
  const wake = runner(root, frame);
  const pointer = pointerOver(root, wake);
  stage.onRestore = wake;

  async function price(name) {
    const list = await page.desk.pricedList(name);
    if (!list.ok) throw new Error(list.reason);
    sum = { date: list.date, listed: list.listed, model: shortModel(list.model.id) };
    sorted = [...list.sites].sort((a, b) => a.result.typical.middle - b.result.typical.middle);
    document.getElementById("prices-count").textContent = String(sorted.length);
    stage.resize();
    arrange();
    match();
  }

  /** Give every site its place. Runs again when the screen gets narrow or wide. */
  function arrange() {
    columns = columnsNow();
    const cents = sorted.map(({ result }) => result.typical.middle / CENT);
    const last = cents.at(-1);
    // A round distance between marks that gives four to nine of them.
    const power = 10 ** Math.floor(Math.log10(last / 4));
    step = [1, 2, 5, 10].map((round) => round * power).find((round) => last / round <= 9);
    width = last * 1.03;
    const filled = new Array(columns).fill(0);
    const old = new Map(plates.map((plate) => [plate.site.agent, plate]));
    plates = sorted.map((site, i) => {
      const column = Math.min(columns - 1, Math.floor((cents[i] / width) * columns));
      const goal = { x: column - (columns - 1) / 2, y: filled[column]++ * PITCH };
      const before = old.get(site.agent);
      return Object.assign(before || { x: goal.x, y: goal.y + 9, wait: 0.15 + i * 0.0035, light: 1 }, { site, goal });
    });
    tallest = Math.max(...filled) * PITCH;
    drawAxis();
  }
  const columnsNow = () => (stage.width && stage.width < 620 ? COLUMNS_PHONE : COLUMNS);

  // --- the picture --------------------------------------------------------------------
  function frame(seconds) {
    stage.resize();
    if (!stage.width || !plates.length) return false;
    if (columnsNow() !== columns) { arrange(); match(); }
    started = true;
    clock += seconds;
    let moving = false;
    const still = calm();
    const slabs = [];
    for (const plate of plates) {
      if (!still && clock < plate.wait) { moving = true; continue; }
      const lift = plate === hot ? 1.15 : 0;
      for (const [key, to, rate] of [["x", plate.goal.x, 7], ["y", plate.goal.y, 8], ["light", plate.match ? 1 : 0, 9], ["out", lift, 14]]) {
        const from = plate[key] ?? 0;
        const next = still ? to : towards(from, to, seconds, rate);
        if (next !== from) moving = true;
        plate[key] = next;
      }
      const light = plate.light;
      const mix = (a, b) => a.map((part, i) => part + (b[i] - part) * light);
      slabs.push({ x: plate.x, y: plate.y, z: plate.out, w: 0.84, d: 1.7, h: PITCH - 0.035, r: 0.2, colour: plate === hot ? BLUE_HOT : mix(PALE, BLUE), glow: plate === hot ? 0.5 : 0, below: 0.7, above: 0.6 });
    }
    for (const key of ["x", "y"]) { const next = still ? 0 : towards(view[key], pointer[key], seconds, 4); if (next !== view[key]) moving = true; view[key] = next; }
    const lens = 0.3;
    const wide = stage.width / stage.height;
    const need = Math.max((columns + 2.4) / wide, tallest * 1.1 + 2.6);
    stage.look({ turn: view.x * 0.1, tilt: 0.16 + view.y * 0.03, distance: need / 2 / Math.tan(lens / 2), at: [0, need / 2 - 1.75, 0], lens });
    stage.draw({ slabs, shadows: shadows(), reach: columns, edge: 0.05, mirror: 0.06 });
    placeWords();
    return moving;
  }

  const shadows = () => {
    const seen = new Map();
    for (const { x, y, goal, wait } of plates) if (clock >= wait || calm()) seen.set(goal.x, Math.max(seen.get(goal.x) || 0, Math.min(y, 3)));
    // Neighbouring columns share a shadow, because the floor takes only a few.
    const groups = [];
    for (const [x, h] of [...seen].sort((a, b) => a[0] - b[0])) {
      const group = groups.at(-1);
      if (group && x - group.to <= 1.01 && groups.length > 20) { group.to = x; group.h = Math.max(group.h, h); } else groups.push({ from: x, to: x, h });
    }
    return groups.slice(0, 24).map(({ from, to, h }) => ({ x: (from + to) / 2, w: to - from + 0.84, d: 1.7, h: h * 0.4 + 0.2, strength: 0.5 }));
  };

  function drawAxis() {
    axis.replaceChildren(...Array.from({ length: Math.floor(width / step) + 1 }, (_, i) => {
      const mark = document.createElement("span");
      mark.textContent = i ? `${Number((i * step).toPrecision(2))}¢` : stage.width < 620 ? "0¢" : "0¢ a question";
      return mark;
    }));
  }

  function placeWords() {
    [...axis.children].forEach((mark, i) => {
      const x = ((i * step) / width) * columns - columns / 2;
      const [left, top] = stage.project([x, 0, 1.6]);
      mark.style.transform = `translate(${left.toFixed(1)}px, ${(top + 10).toFixed(1)}px)${i ? " translateX(-50%)" : ""}`;
      mark.hidden = stage.width < 560 && i % 2 === 1;
    });
    if (!hot) return;
    const [left, top] = stage.project([hot.x, hot.y + PITCH, hot.out + 0.8]);
    const half = tip.offsetWidth / 2;
    tip.style.transform = `translate(${Math.min(Math.max(left, half + 4), stage.width - half - 4).toFixed(1)}px, ${(top - 12).toFixed(1)}px) translate(-50%, -100%)`;
  }

  function find(event) {
    const box = root.getBoundingClientRect();
    const [x, y] = [event.clientX - box.left, event.clientY - box.top];
    let best = null;
    let nearest = 26 ** 2;
    for (const plate of plates) {
      if (!plate.match) continue;
      const [px, py] = stage.project([plate.goal.x, plate.goal.y + PITCH / 2, 0.85]);
      const away = (px - x) ** 2 * 0.6 + ((py - y) * 2.2) ** 2;
      if (away < nearest) { nearest = away; best = plate; }
    }
    return best;
  }

  function point(plate) {
    if (plate === hot) return;
    hot = plate;
    tip.hidden = !plate;
    if (plate) {
      const { site } = plate;
      const name = document.createElement("b");
      name.textContent = site.name;
      tip.replaceChildren(name, `About ${formatEstimate(site.result.typical.middle)}, at most ${formatEstimate(site.result.most.middle)}`);
    }
    for (const row of body.rows) row.classList.toggle("on", row.dataset.agent === plate?.site.agent);
    wake();
  }
  root.addEventListener("pointermove", (event) => point(find(event)));
  root.addEventListener("pointerleave", () => point(null));
  root.addEventListener("click", (event) => {
    const plate = find(event);
    if (!plate) return;
    if (event.pointerType === "touch" && plate !== hot) point(plate); // no hover: the first tap names it
    else open(plate.site);
  });
  const open = (site) => page.showPriceCheck?.({ address: site.agent, model: model.value }, { scroll: true });

  // --- search and table ---------------------------------------------------------------
  function match() {
    const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
    for (const plate of plates) plate.match = words.every((word) => `${plate.site.name} ${plate.site.page}`.toLowerCase().includes(word));
    if (hot && !hot.match) point(null);
    drawTable();
    wake();
  }

  function drawTable() {
    const value = { name: ({ name }) => name.toLowerCase(), typical: ({ result }) => result.typical.middle, most: ({ result }) => result.most.middle, agents: ({ shape }) => shape.length }[order.by];
    const found = plates.filter((plate) => plate.match).map(({ site }) => site).sort((a, b) => (value(a) < value(b) ? -1 : value(a) > value(b) ? 1 : 0) * (order.down ? -1 : 1));
    body.replaceChildren(...found.slice(0, rows).map((site) => {
      const row = document.createElement("tr");
      row.dataset.agent = site.agent;
      const head = document.createElement("th");
      head.scope = "row";
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = site.name;
      button.title = "Show how this was worked out";
      button.addEventListener("click", () => open(site));
      head.append(button);
      row.append(head, ...[formatEstimate(site.result.typical.middle), formatEstimate(site.result.most.middle), String(site.shape.length)].map((text) => Object.assign(document.createElement("td"), { textContent: text })));
      const plate = plates.find((item) => item.site === site);
      row.addEventListener("pointerenter", () => point(plate));
      row.addEventListener("pointerleave", () => point(null));
      return row;
    }));
    const searched = search.value.trim();
    caption.textContent = `${searched ? `${found.length} ${found.length === 1 ? "match" : "matches"}. ` : ""}${plates.length} of ${sum.listed} listed sites could be read on ${DATE.format(new Date(sum.date))}. Estimated prices on ${sum.model}.`;
    more.hidden = found.length <= rows;
    for (const head of table.tHead.rows[0].cells) {
      const on = head.firstElementChild.dataset.order === order.by;
      head.setAttribute("aria-sort", on ? (order.down ? "descending" : "ascending") : "none");
    }
  }

  search.addEventListener("input", () => { rows = FIRST; match(); });
  model.addEventListener("change", () => price(model.value));
  more.addEventListener("click", () => { rows += 25; drawTable(); });
  table.tHead.addEventListener("click", ({ target }) => {
    const by = target.closest("button")?.dataset.order;
    if (!by) return;
    order = { by, down: order.by === by ? !order.down : false };
    drawTable();
  });

  // Hold the fall until the picture is on screen for the first time.
  new IntersectionObserver((entries, watcher) => { if (entries[0].isIntersecting) { watcher.disconnect(); if (!started) clock = 0; wake(); } }, { threshold: 0.25 }).observe(root);
  await price(COMMON_MODEL);
}

const linear = (hex) => [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255) ** 2.2);
const BLUE = linear(day.blue);
const BLUE_HOT = linear("#14181f");
const PALE = linear("#dfe1e7");

// The price check: an address goes in, three prices and their working come out.
//
// The picture is a unit chart in 3D. The blue plate is one typical question. All the
// plates together are the most that one question could cost.

import { COMMON_MODEL, MODELS_TO_COMPARE, priceSource, workingMost } from "../lib/desk.js";
import { formatEstimate } from "../lib/money.js";
import { priceQuestion } from "../lib/pricecheck.js";
import { copyBadge, drawBadge } from "./badge.js";
import { BASE, page } from "./page.js";
import { day } from "./colours.js";
import { calm, makeStage, pointerOver, runner, towards } from "./stage.js";

const TRIES = ["Rayo", "Pricing Beacon", "Agent Atlas"];
const MOST_PLATES = 400;
const NAMED = "(named)"; // the choice "the model this site names"

export const shortModel = (id) => String(id).split("/").pop();
const count = (number, word) => `${number.toLocaleString("en-US")} ${word}${number === 1 ? "" : "s"}`;
const el = (tag, text = "", attributes = {}) => { const node = document.createElement(tag); node.textContent = text; for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value); return node; };

export function fillModels(select, chosen = COMMON_MODEL) {
  select.replaceChildren(...MODELS_TO_COMPARE.map((id) => el("option", `${shortModel(id)}${id === COMMON_MODEL ? " (most common)" : ""}`, { value: id })));
  select.value = chosen;
}

export function startCheck() {
  const $ = (id) => document.getElementById(`check-${id}`);
  const [form, address, model, go, problem, result, caption] = ["form", "address", "model", "go", "problem", "result", "caption"].map($);
  const scene = plates($("stage"));
  let shown = null; // the last answer of desk.price()
  let turn = 0;
  fillModels(model);

  /** Price a site and show it. Resolves to desk.price()'s answer. */
  async function check(place, wanted = "", { quiet = false } = {}) {
    const mine = ++turn;
    result.setAttribute("aria-busy", "true");
    problem.hidden = true;
    go.disabled = true;
    const found = await page.desk.price(place, wanted).catch((error) => { console.error(error); return { ok: false, reason: "Something went wrong here. Try once more." }; });
    if (mine !== turn) return found;
    go.disabled = false;
    result.setAttribute("aria-busy", "false");
    if (!found.ok) {
      if (!quiet) { problem.textContent = found.reason; problem.hidden = false; }
      return found;
    }
    shown = found;
    offer(found, wanted);
    draw();
    return found;
  }

  /** The model list, with the site's own model in it. */
  function offer({ shape, model: used }, wanted) {
    const others = [...model.options].filter((option) => option.dataset.extra);
    for (const option of others) option.remove();
    if (shape.model && !MODELS_TO_COMPARE.includes(shape.model)) model.prepend(el("option", `${shortModel(shape.model)} (this site’s choice)`, { value: shape.model, "data-extra": NAMED }));
    if (![...model.options].some((option) => option.value === used.name)) model.prepend(el("option", shortModel(used.name), { value: used.name, "data-extra": "asked" }));
    model.value = used.name;
    if (wanted && !model.value) model.value = COMMON_MODEL;
  }

  function draw() {
    const { site, address: where, shape, model: used, result: { least, typical, most } } = shown;
    $("site").textContent = `${site}, on ${shortModel(used.name)}`;
    $("typical").textContent = formatEstimate(typical.middle);
    $("typical-why").textContent = `Somewhere between ${formatEstimate(typical.low)} and ${formatEstimate(typical.high)}. ${count(typical.calls, "call")} to the model.`;
    $("least").textContent = formatEstimate(least.middle);
    $("least-why").textContent = "If it answers at once, without looking anything up.";
    $("most").textContent = formatEstimate(most.middle);
    $("most-why").textContent = most.calls === 1 ? "This site has no tools, so it answers in one go." : `If its agents used all ${count(most.calls, "call")} that the runtime allows. Rare.`;
    const ratio = most.middle / typical.middle;
    caption.replaceChildren(el("i"), ratio < 1.5 ? "One typical question. This site cannot cost much more." : `One typical question. All ${count(Math.round(ratio), "plate")}: the most it could cost.`);
    scene.show(ratio);
    $("steps").replaceChildren(...working(shape, typical, most, used));
    drawBadge({ site, address: where, price: typical.middle, typed: where.startsWith(BASE) });
    result.dataset.site = where;
  }

  function working(shape, typical, most, used) {
    const table = el("table");
    const row = (cells, tag = "td") => { const line = el("tr"); cells.forEach((cell, i) => line.append(el(i || tag === "th" ? tag : "th", String(cell), i > 1 ? { class: "n", ...(tag === "th" ? { scope: "col" } : {}) } : { scope: tag === "th" ? "col" : "row" }))); return line; };
    const head = el("thead");
    head.append(row(["Agent", "What it does", "Calls", "Tokens read", "Tokens written"], "th"));
    const body = el("tbody");
    const n = (value) => Math.round(value).toLocaleString("en-US");
    for (const step of typical.steps) body.append(row([step.agent, step.why, step.calls, n(step.input), n(step.output)]));
    table.append(head, body);
    const { price } = used;
    const rate = (perToken) => `$${Number((perToken / 1e6).toPrecision(3))}`; // picodollars a token = dollars a million tokens x 1e6
    return [
      table,
      el("p", `Each call sends the agent’s whole instructions and tools again: ${n(shape.front.perStep)} tokens for the front agent here. Every look-up result is sent again on each later step, which is why longer jobs cost more than their share.`),
      el("p", `${shortModel(used.id)} costs ${rate(price.input)} for a million tokens read and ${rate(price.output)} for a million written. Source: ${priceSource(used)}.`),
      el("p", workingMost({ most })),
      ...(shape.partners.length ? [el("p", `It can also call ${count(shape.partners.length, "partner site")}. That would add their cost, on your key, after you agree.`)] : []),
    ];
  }

  form.addEventListener("submit", (event) => { event.preventDefault(); check(address.value, model.value); });
  model.addEventListener("change", async () => {
    if (!shown) return;
    const used = await page.desk.modelPrice(model.value);
    if (used.ok === false) { problem.textContent = used.reason; problem.hidden = false; return; }
    shown = { ...shown, model: used, result: priceQuestion(shown.shape, used.price) };
    problem.hidden = true;
    draw();
  });
  for (const name of TRIES) {
    const button = el("button", name, { type: "button" });
    button.addEventListener("click", () => { address.value = name; check(name, model.value); });
    $("tries").append(button);
  }
  document.getElementById("badge-copy").addEventListener("click", copyBadge);

  // The assistant and the price list use the same check as the form.
  page.showPriceCheck = async ({ address: place, model: wanted = "" }, { scroll = false } = {}) => {
    address.value = place;
    if (scroll) document.getElementById("check").scrollIntoView();
    const found = await check(place, wanted || model.value);
    return found.ok ? { ok: true, shown: found.site, typical: formatEstimate(found.result.typical.middle), most: formatEstimate(found.result.most.middle), where: "In the price check, further up on this page" } : found;
  };

  // A badge links here with ?site=. Otherwise the page starts with its own price.
  const asked = new URLSearchParams(location.search).get("site");
  if (asked) return page.showPriceCheck({ address: asked.slice(0, 500) }, { scroll: true });
  return check(BASE, "", { quiet: true });
}

/** The field of plates. show(ratio) lays out as many as "typical" fits into "most". */
function plates(root) {
  const stage = makeStage(root.querySelector("canvas"));
  let tiles = [];
  let clock = 0;
  let view = { reach: 8, x: 0, y: 0 };
  let want = 8;
  let depth = 4;
  let wideness = 4;
  const wake = runner(root, frame);
  const pointer = pointerOver(root, wake);
  stage.onRestore = wake;

  function frame(seconds) {
    stage.resize();
    if (!stage.width) return false;
    clock = calm() ? 99 : clock + seconds;
    let moving = false;
    const slabs = [];
    for (const tile of tiles) {
      const since = clock - tile.wait;
      if (since <= 0) { moving = true; continue; }
      const t = Math.min(1, since / 0.55);
      if (t < 1) moving = true;
      const fall = 1 - (1 - t) ** 3;
      const lift = tile.first ? 0.34 * Math.min(1, Math.max(0, (since - 0.5) / 0.4)) : 0;
      if (tile.first && since < 1) moving = true;
      slabs.push({ x: tile.x, z: tile.z, y: (1 - fall) * 2.6 + lift, w: 0.86 * tile.size, d: 0.86, h: 0.2, r: 0.17, colour: tile.first ? day.blue : "#d5d8df", alpha: Math.min(1, t * 3), glow: tile.first ? 0.25 : 0, below: 0.4 });
    }
    for (const [key, to] of [["reach", want], ["x", pointer.x], ["y", pointer.y]]) {
      const next = calm() ? to : towards(view[key], to, seconds, 4);
      if (next !== view[key]) moving = true;
      view[key] = next;
    }
    const lens = 0.42;
    const wide = stage.width / stage.height;
    const distance = Math.max((view.reach * 0.98) / wide, depth * 0.6 + 1.9) / 2 / Math.tan(lens / 2);
    stage.look({ turn: -0.42 + view.x * 0.12, tilt: 0.56 + view.y * 0.05, distance, at: [0, 0.1, 0], lens, shift: [0, 0.03] });
    stage.draw({ slabs, shadows: tiles.length ? [{ w: wideness, d: depth, h: 0.2, strength: 0.3 }] : [], reach: view.reach * 1.3, edge: 0.05 });
    return moving;
  }

  return {
    show(ratio) {
      const each = Math.max(1, Math.ceil(ratio / MOST_PLATES));
      const total = Math.max(1, Math.round(ratio / each));
      const across = Math.max(1, Math.ceil(Math.sqrt(total * 1.7)));
      const down = Math.ceil(total / across);
      tiles = Array.from({ length: total }, (_, i) => {
        const [column, row] = [i % across, Math.floor(i / across)];
        return { x: column - (across - 1) / 2, z: (down - 1) / 2 - row, first: i === 0, size: 1, wait: 0.012 * (column + row * 2) * Math.min(1, 40 / across) };
      });
      clock = 0;
      depth = down - 0.14;
      wideness = across - 0.14;
      want = (across + down * 0.7) * 1.02;
      wake();
    },
  };
}

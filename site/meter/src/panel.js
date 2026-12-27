// What the visitor sees: a small pill in the corner that opens into the whole bill.
//
// It lives in its own shadow tree, so the site's styles and the meter's cannot disturb
// each other. It is built from plain elements, never from strings of HTML, because the
// names of other sites' agents appear in it.

import { CENT, formatLimit, formatMoney, picoFromCents } from "../../lib/money.js";
import { niceName, receiptText } from "./meter.js";

// The site's own agents are cool colours, starting with ink for the one the visitor talks
// to. Other sites' agents are warm. Every colour also has a name beside it.
const OWN = ["var(--ink)", "var(--blue)", "var(--teal)", "var(--violet)"];
const PARTNER = ["var(--orange)", "var(--pink)"];
const REST = "var(--soft)";
const LADDER = [0.5, 1, 2, 3, 5, 10, 20, 50, 100, 200, 500];

const STYLE = `
:host { all: initial; position: fixed; z-index: 2147483000; bottom: max(16px, env(safe-area-inset-bottom)); left: max(16px, env(safe-area-inset-left)); color-scheme: light;
  --surface: #ffffff; --ink: #14181f; --soft: #5b6068; --line: #e4e5e8; --well: #f3f4f5; --focus: #2f6bff;
  --blue: #2f6bff; --teal: #0f9a85; --violet: #7c5ce6; --orange: #ee5a33; --pink: #d6458f; --alert: #b93815;
  font: 400 14px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; color: var(--ink); }
:host([data-corner="right"]) { left: auto; right: max(16px, env(safe-area-inset-right)); }
:host([data-look="dark"]) { color-scheme: dark; --surface: #15171b; --ink: #f1f2f4; --soft: #a6abb3; --line: #2c3036; --well: #1f2227; --focus: #7aa2ff;
  --blue: #4c84ff; --teal: #1fa68e; --violet: #9076f0; --orange: #ea6640; --pink: #e0569b; --alert: #ff9b7d; }
* { box-sizing: border-box; margin: 0; }
[hidden] { display: none !important; }
button, input { font: inherit; color: inherit; }
button { cursor: pointer; background: none; border: 0; padding: 0; }
:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
.pill { display: flex; align-items: center; gap: 10px; min-height: 44px; padding: 0 16px 0 12px; border-radius: 22px; background: var(--surface); box-shadow: 0 0 0 1px var(--line), 0 8px 28px rgb(20 24 31 / .14); transition: transform .25s cubic-bezier(.2,.8,.2,1); }
.pill:hover { transform: translateY(-2px); }
.pill b { font-weight: 600; font-variant-numeric: tabular-nums; }
.pill span { color: var(--soft); }
.stack { display: flex; flex-direction: column-reverse; gap: 1px; width: 14px; height: 24px; padding: 2px; border-radius: 4px; background: var(--well); overflow: hidden; }
.stack i { display: block; border-radius: 1.5px; min-height: 1.5px; transition: height .3s; }
.panel { width: min(340px, calc(100vw - 32px)); max-height: min(620px, calc(100vh - 32px)); overflow: auto; padding: 18px 20px 16px; border-radius: 22px; background: var(--surface); box-shadow: 0 0 0 1px var(--line), 0 24px 64px rgb(20 24 31 / .2); }
header { display: flex; align-items: center; justify-content: space-between; }
h2 { font-size: 13px; font-weight: 500; color: var(--soft); }
.close { width: 32px; height: 32px; margin: -6px -8px -6px 0; border-radius: 16px; position: relative; }
.close::before, .close::after { content: ""; position: absolute; left: 10px; top: 15px; width: 12px; height: 2px; border-radius: 1px; background: var(--soft); transform: rotate(45deg); }
.close::after { transform: rotate(-45deg); }
.close:hover { background: var(--well); }
.total { display: flex; align-items: baseline; gap: 8px; margin: 6px 0 12px; }
.total b { font-size: 44px; line-height: 1; font-weight: 600; letter-spacing: -.02em; }
.total span { color: var(--soft); }
.bar { display: flex; gap: 2px; height: 8px; border-radius: 4px; background: var(--well); overflow: hidden; }
.bar i { display: block; min-width: 2px; transition: width .3s; }
.lines { list-style: none; padding: 0; margin: 12px 0 0; }
.lines li { display: grid; grid-template-columns: 10px 1fr auto; column-gap: 10px; align-items: baseline; padding: 7px 0; border-top: 1px solid var(--line); }
.lines li:first-child { border-top: 0; }
.dot { width: 10px; height: 10px; border-radius: 3px; align-self: center; }
.who { min-width: 0; overflow-wrap: anywhere; }
.who small { display: block; font-size: 12px; color: var(--soft); }
.working .dot { animation: pulse 1s ease-in-out infinite alternate; }
@keyframes pulse { to { opacity: .35; } }
.amount { font-variant-numeric: tabular-nums; font-weight: 500; }
.note { margin-top: 12px; padding: 10px 12px; border-radius: 12px; background: var(--well); font-size: 13px; }
.note.stop { color: var(--alert); font-weight: 500; }
.limit { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 14px; padding-top: 14px; border-top: 1px solid var(--line); }
.steps { display: flex; align-items: center; background: var(--well); border-radius: 18px; }
.steps button { width: 36px; height: 36px; border-radius: 18px; font-size: 18px; line-height: 1; }
.steps button:hover { background: var(--line); }
.steps label { display: flex; align-items: baseline; }
.steps input { width: 46px; border: 0; background: none; text-align: right; font-weight: 600; font-variant-numeric: tabular-nums; padding: 6px 0; border-radius: 6px; appearance: textfield; -moz-appearance: textfield; }
.steps input::-webkit-outer-spin-button, .steps input::-webkit-inner-spin-button { appearance: none; margin: 0; }
.off { display: flex; align-items: center; gap: 8px; margin-top: 8px; font-size: 13px; color: var(--soft); min-height: 28px; }
.off input { width: 16px; height: 16px; accent-color: var(--focus); }
footer { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 10px; padding-top: 12px; border-top: 1px solid var(--line); font-size: 12px; color: var(--soft); }
footer button { flex: none; font-size: 13px; font-weight: 500; color: var(--ink); min-height: 32px; padding: 0 12px; border-radius: 16px; background: var(--well); }
footer button:hover { background: var(--line); }
form { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 12px; padding: 12px; border-radius: 12px; background: var(--well); font-size: 13px; }
form p, form button { grid-column: 1 / -1; }
form label { display: grid; gap: 4px; color: var(--soft); }
form input { width: 100%; padding: 8px 10px; border-radius: 8px; border: 1px solid var(--line); background: var(--surface); }
form button { min-height: 36px; border-radius: 18px; background: var(--ink); color: var(--surface); font-weight: 500; }
.heard { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
@media (prefers-reduced-motion: reduce) { * { transition: none !important; animation: none !important; } }
@media (forced-colors: active) { .pill, .panel { border: 1px solid; } .bar i, .stack i, .dot { forced-color-adjust: none; } }
`;

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (name === "class") node.className = value;
    else if (name.startsWith("on")) node.addEventListener(name.slice(2), value);
    else if (name in node && typeof value !== "string") node[name] = value;
    else node.setAttribute(name, value);
  }
  node.append(...children);
  return node;
}

/**
 * The colour of each line on a bill. The site's own agents get one each. All the agents
 * of another site share one, because that site is what the visitor said yes to.
 */
export function paint(lines) {
  let own = 0;
  const sites = [];
  const colours = new Map();
  for (const line of lines) {
    if (line.partner && !sites.includes(line.site)) sites.push(line.site);
    colours.set(line.key, line.partner ? PARTNER[sites.indexOf(line.site)] || REST : line.front ? OWN[0] : OWN[++own] || REST);
  }
  return colours;
}

export function mountPanel({ ledger, book, corner = "left", look = "auto", host = document.body }) {
  const root = el("on-your-tab", { "data-corner": corner });
  const shadow = root.attachShadow({ mode: "open" });
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(STYLE);
    shadow.adoptedStyleSheets = [sheet];
  } catch { shadow.append(el("style", {}, STYLE)); }

  const dark = matchMedia("(prefers-color-scheme: dark)");
  const setLook = () => root.setAttribute("data-look", look === "auto" ? (dark.matches ? "dark" : "light") : look);
  dark.addEventListener("change", setLook);
  setLook();

  // --- the pill ---
  const glyph = el("div", { class: "stack", "aria-hidden": "true" });
  const pillAmount = el("b");
  const pillLimit = el("span");
  const pill = el("button", { class: "pill", type: "button", "aria-expanded": "false", onclick: () => open(true) }, glyph, pillAmount, pillLimit);

  // --- the panel ---
  const total = el("b");
  const ofLimit = el("span");
  const bar = el("div", { class: "bar", role: "img" });
  const list = el("ul", { class: "lines" });
  const note = el("p", { class: "note", hidden: true });
  const simulated = el("p", { class: "note", hidden: true }, "Simulation. No AI model is called and no money is spent.");
  const input = el("input", { type: "number", min: "0", step: "any", inputmode: "decimal", "aria-label": "Limit in cents for each question", onchange: () => choose(Number(input.value)) });
  const step = (direction) => {
    const now = ledger.limit === Infinity ? LADDER[LADDER.length - 1] : ledger.limit / CENT;
    choose(direction > 0 ? LADDER.find((rung) => rung > now) ?? now : [...LADDER].reverse().find((rung) => rung < now) ?? now);
  };
  const steps = el("div", { class: "steps" },
    el("button", { type: "button", "aria-label": "Lower the limit", onclick: () => step(-1) }, "−"),
    el("label", {}, input, "¢"),
    el("button", { type: "button", "aria-label": "Raise the limit", onclick: () => step(1) }, "+"));
  const off = el("input", { type: "checkbox", onchange: () => ledger.setLimit(off.checked ? Infinity : picoFromCents(Number(input.value) || 5)) });
  const prices = el("span");
  const copy = el("button", { type: "button", onclick: copyReceipt }, "Copy receipt");
  const typed = priceForm();
  const heard = el("div", { class: "heard", role: "status" });
  const panel = el("section", { class: "panel", hidden: true, "aria-label": "On Your Tab: what this question costs", onkeydown: (event) => { if (event.key === "Escape") open(false); } },
    el("header", {}, el("h2", {}, "This question"), el("button", { class: "close", type: "button", "aria-label": "Close", onclick: () => open(false) })),
    el("p", { class: "total" }, total, ofLimit), bar, list, note, simulated, typed.form,
    el("div", { class: "limit" }, el("span", {}, "Limit for each question"), steps),
    el("label", { class: "off" }, off, "No limit, only count"),
    el("footer", {}, prices, copy));
  shadow.append(pill, panel, heard);

  function open(yes) {
    panel.hidden = !yes;
    pill.hidden = yes;
    pill.setAttribute("aria-expanded", String(yes));
    draw();
    (yes ? panel.querySelector(".close") : pill).focus({ preventScroll: true });
  }

  function choose(cents) {
    const pico = picoFromCents(cents);
    if (pico === null) return draw(); // put the last good value back
    ledger.setLimit(pico);
  }

  async function copyReceipt() {
    const text = receiptText(ledger.receipt(), book);
    try { await navigator.clipboard.writeText(text); copy.textContent = "Copied"; } catch { copy.textContent = "Could not copy"; }
    setTimeout(() => { copy.textContent = "Copy receipt"; }, 1600);
  }

  function priceForm() {
    const numbers = [["input", "Reading, $ per million tokens"], ["output", "Writing, $ per million tokens"]].map(([name, text]) => [name, el("input", { type: "number", min: "0", step: "any", required: true, inputmode: "decimal" }), text]);
    const words = el("p");
    let model = "";
    const form = el("form", { hidden: true, onsubmit: (event) => {
      event.preventDefault();
      book.setPrice(model, Object.fromEntries(numbers.map(([name, field]) => [name, Number(field.value)])));
      form.hidden = true;
      heard.textContent = "Price saved. Ask your question again.";
    } }, words, ...numbers.map(([, field, text]) => el("label", {}, text, field)), el("button", { type: "submit" }, "Use this price"));
    return { form, ask(name) { model = name; words.textContent = `No public price was found for “${name.slice(0, 80)}”. Your AI provider's price page has it.`; form.hidden = false; } };
  }

  // --- drawing, at most once a frame ---
  let shown = 0;
  let queued = false;
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  function draw() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      const question = ledger.current;
      const target = ledger.running(question);
      const gap = target - shown;
      shown = still.matches || Math.abs(gap) < CENT / 500 ? target : shown + gap * 0.22;
      render(question, target);
      if (shown !== target) draw();
    });
  }

  let last = "";
  function render(question, target) {
    const limited = ledger.limit !== Infinity;
    pillAmount.textContent = formatMoney(shown);
    pillLimit.textContent = `${limited ? `of ${formatLimit(ledger.limit)}` : "no limit"}${question?.simulated ? " · simulated" : ""}`;
    pill.setAttribute("aria-label", `${question?.simulated ? "Simulation. " : ""}This question has cost ${formatMoney(target)}${limited ? ` of your ${formatLimit(ledger.limit)} limit` : ""}. Open the bill.`);
    const lines = question ? [...question.lines.values()] : [];
    const colours = paint(lines);
    const whole = Math.max(limited ? ledger.limit : 0, target, 1);
    const share = (line) => `${((line.money + line.live) / whole) * 100}%`;
    fill(glyph, lines, (piece, line) => { piece.style.height = share(line); piece.style.background = colours.get(line.key); });
    if (panel.hidden) return;
    total.textContent = formatMoney(shown);
    ofLimit.textContent = limited ? `of your ${formatLimit(ledger.limit)} limit` : "no limit set";
    fill(bar, lines, (piece, line) => { piece.style.width = share(line); piece.style.background = colours.get(line.key); });
    bar.setAttribute("aria-label", lines.length ? lines.map((line) => `${niceName(line.agent)} ${formatMoney(line.money + line.live)}`).join(", ") : "Nothing spent yet");
    const now = JSON.stringify(lines);
    if (now !== last) {
      last = now;
      list.replaceChildren(...(lines.length ? lines.map((line) => row(line, colours.get(line.key))) : [el("li", {}, el("span"), el("span", { class: "who" }, "Ask a question and each agent's share appears here."), el("span"))]));
    }
    simulated.hidden = !question?.simulated;
    note.hidden = !question?.stopped;
    note.className = "note stop";
    if (question?.stopped) note.textContent = stopWords(question);
    if (shadow.activeElement !== input) input.value = limited ? String(Number((ledger.limit / CENT).toFixed(2))) : "";
    input.disabled = !limited;
    off.checked = !limited;
    prices.textContent = priceWords();
  }

  function fill(parent, lines, dress) {
    while (parent.children.length > lines.length) parent.lastChild.remove();
    while (parent.children.length < lines.length) parent.append(el("i"));
    lines.forEach((line, i) => dress(parent.children[i], line));
  }

  function row(line, colour) {
    const dot = el("span", { class: "dot", "aria-hidden": "true" });
    dot.style.background = colour;
    const calls = `${line.calls} ${line.calls === 1 ? "call" : "calls"}${line.estimated ? ", partly estimated" : ""}${line.stopped ? ", stopped" : ""}`;
    return el("li", line.active ? { class: "working" } : {}, dot,
      el("span", { class: "who" }, niceName(line.agent), el("small", {}, line.partner ? `Another site: ${line.site} · ${calls}` : calls)),
      el("span", { class: "amount" }, formatMoney(line.money + line.live)));
  }

  function priceWords() {
    const found = [...book.found.values()].pop();
    if (!found) return "Prices: OpenRouter's public list";
    if (found.how === "own") return "This model runs on your computer. It costs no money.";
    if (found.how === "typed") return "Prices: the ones you typed in";
    return found.live ? `Prices: OpenRouter's public list, ${found.date}` : `Prices: a saved copy, ${found.date}`;
  }

  ledger.on(({ kind, question, model }) => {
    if (kind === "unpriced") {
      typed.ask(model);
      heard.textContent = `No price was found for ${model}.`;
      if (panel.hidden) open(true);
    }
    if (kind === "question") { typed.form.hidden = true; shown = 0; }
    if (kind === "stop" && question) heard.textContent = stopWords(question);
    draw();
  });
  host.append(root);
  draw();
  return { root, open, remove: () => root.remove() };
}

function stopWords(question) {
  const { stopped } = question;
  const who = stopped.partner ? `${niceName(stopped.who)} from ${stopped.site}` : niceName(stopped.who);
  return `${who} was stopped at your limit of ${formatLimit(question.limit)}. ${formatMoney(question.spent)} was spent.`;
}

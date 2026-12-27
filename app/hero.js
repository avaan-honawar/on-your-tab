// The simulation at the top of the page. The official runtime runs two made-up sites, the
// meter counts and stops them, and this file draws what the meter reports: one plate for
// each call to the AI model, as thick as the money it cost.

import { Engine } from "../runtime/engine.js";
import { CENT, formatEstimate, formatLimit, formatMoney } from "../lib/money.js";
import { createMeter, niceName } from "../meter/src/meter.js";
import { PriceBook } from "../meter/src/pricebook.js";
import { HOME, PRICES, QUESTION, standIns } from "../demo/world.js";
import { coloursOf, day } from "./colours.js";
import { calm, makeStage, pointerOver, runner, towards } from "./stage.js";
const whole = (n) => Math.round(n * devicePixelRatio) / devicePixelRatio;

const UNIT = 0.62; // height of one cent
const GAP = 0.014;
const LENS = 0.36;
const TURN = -0.62;

const CAST = [
  { agent: "planner", name: "Planner", colour: "ink", note: "this site" },
  { agent: "weather", name: "Weather", colour: "blue", note: "" },
  { agent: "food_finder", name: "Food finder", colour: "teal", note: "" },
  { agent: "boat_trips", name: "Boat Trips", colour: "orange", note: "another site" },
];

export function startHero({ recorded, onRun }) {
  const $ = (id) => document.getElementById(id);
  const root = $("hero-stage");
  const stage = makeStage(root.querySelector("canvas"));
  const [tag, total, state, ghostTag, button, heard] = ["demo-limit-tag", "demo-total", "demo-state", "demo-ghost", "demo-run", "demo-heard"].map($);
  const amount = total.querySelector("b");
  const limitText = tag.querySelector("b");
  const wentTo = recorded.unlimited.steps.filter(([agent]) => agent === "boat_trips").map(([, cents]) => cents);

  // --- what is on the stage ---
  let plates = []; // { hold, money, shown, glow, colour }
  let ghosts = []; // { height, shown, alpha, wait }
  let limit = 5; // cents, or null
  let glass = { at: 5 * UNIT, glow: 0, alpha: 1 };
  let view = { fit: 4.3, x: 0, y: 0 };
  let counted = 0;
  let meter = null;
  let ending = null; // { halted } of the run in progress
  let running = null;
  let phase = "idle";
  let tall = 150; // height of the amount and the words under it
  const note = root.querySelector(".sim-note");

  $("demo-question").textContent = QUESTION;
  $("demo-expected").textContent = `Price check: about ${formatEstimate((recorded.expected.own + recorded.expected.partner) * CENT)}`;
  const rows = new Map(CAST.map(({ agent, name: title, colour, note }) => {
    const row = document.createElement("li");
    row.style.setProperty("--c", day[colour]);
    const name = document.createElement("span");
    name.textContent = title;
    const small = document.createElement("small");
    small.textContent = note;
    name.append(small);
    const money = document.createElement("b");
    money.textContent = "0¢";
    row.append(document.createElement("i"), name, money);
    $("demo-spenders").append(row);
    return [agent, { row, small, money, note }];
  }));

  const wake = runner(root, frame);
  const pointer = pointerOver(root.closest("section"), wake);
  stage.onRestore = wake;

  function frame(seconds) {
    stage.resize();
    if (!stage.width) return false;
    const still = calm();
    const ease = (from, to, rate) => (still ? to : towards(from, to, seconds, rate));
    const narrow = stage.width < 560;
    const size = narrow ? 1.7 : 2.2;
    let moving = false;
    const move = (thing, key, to, rate) => { const next = ease(thing[key], to, rate); if (next !== to || next !== thing[key]) moving = true; thing[key] = next; return next; };

    const slabs = [];
    let y = 0;
    for (const plate of plates) {
      const h = move(plate, "shown", (plate.money / CENT) * UNIT, 15);
      move(plate, "glow", plate.live ? 0.9 : 0, 7);
      const thick = Math.max(h - GAP, 0.009);
      slabs.push({ y, w: size, d: size, h: thick, r: size * 0.19, turn: TURN, colour: plate.colour, glow: plate.glow, below: y > 0 ? 1 : 0.6, above: 1 });
      y += Math.max(h, 0.012);
    }
    const top = y;
    const marker = limit ?? 5; // without a limit, the glass shows where 5 cents would have been
    move(glass, "at", marker * UNIT, 7);
    move(glass, "glow", phase === "stopped" ? 0.35 : 0, phase === "stopped" ? 10 : 2.5);
    move(glass, "alpha", limit === null ? 0.5 : 1, 6);
    slabs.push({ y: glass.at, w: size * 1.32, d: size * 1.32, h: 0.055, r: size * 0.27, turn: TURN, colour: "#ffffff", kind: 2, alpha: glass.alpha, glow: glass.glow + (glass.flash || 0) });
    if (glass.flash) move(glass, "flash", 0, 3);

    let rise = glass.at + 0.09;
    for (const ghost of ghosts) {
      if (ghost.wait > 0 && !still) { ghost.wait -= seconds; moving = true; break; }
      move(ghost, "shown", ghost.height, 9);
      const fade = Math.max(0, 1 - (rise + ghost.height * 0.6 - glass.at) / 2.5);
      if (fade > 0.02) slabs.push({ y: rise, w: size, d: size, h: Math.max(ghost.shown - GAP * 2, 0.01), r: size * 0.19, turn: TURN, colour: day.orange, kind: 1, alpha: fade * Math.min(1, ghost.shown / ghost.height) });
      rise += ghost.shown;
    }

    const want = Math.max(glass.at + (ghosts.length ? 2.35 : 1.15), top + 0.75, 3.5);
    move(view, "fit", want, want > 6 ? 5 : 3.2);
    move(view, "x", pointer.x, 5);
    move(view, "y", pointer.y, 5);
    const across = narrow ? 0.3 : 0.33;
    const seen = view.fit * 1.2 + (narrow ? 1.1 : 1.35); // how much height the camera takes in
    const distance = seen / 2 / Math.tan(LENS / 2);
    stage.look({ turn: view.x * 0.09, tilt: 0.2 + view.y * 0.035, distance, at: [0, seen * 0.5 - view.fit * 0.12 - 0.75, 0], lens: LENS, shift: [across - 0.5, 0] });
    stage.draw({ slabs, shadows: [{ w: size, d: size, h: Math.min(top, 5), turn: TURN, strength: Math.min(1, 0.25 + top * 2.2) }], reach: 7, mirror: 0.07 });

    // --- the words that ride along ---
    const right = (width, corner) => (width / 2 - corner) * (Math.abs(Math.cos(TURN)) + Math.abs(Math.sin(TURN))) + corner;
    const lineY = stage.project([0, top, 0])[1];
    const glassY = stage.project([0, glass.at + 0.03, 0])[1];
    const x = Math.round(stage.project([right(size * 1.32, size * 0.27), glass.at, 0])[0] + (narrow ? 6 : 14));
    const low = stage.height - (narrow ? tall + note.offsetHeight + 14 : 268);
    const high = limit === null ? 12 : glassY + 12;
    total.style.transform = `translate(${whole(x)}px, ${whole(Math.min(Math.max(lineY, high), low))}px)`; // whole screen pixels, or the line above the number blurs
    tag.style.transform = `translate(${x}px, ${(glassY - (narrow ? 30 : 34)).toFixed(1)}px)`;
    ghostTag.style.transform = `translate(${x}px, ${(glassY - (narrow ? 112 : 118)).toFixed(1)}px)`;

    const spent = meter ? meter.ledger.running() : 0;
    const before = counted;
    counted = still ? spent : Math.abs(spent - counted) < CENT / 400 ? spent : counted + (spent - counted) * (1 - Math.exp(-seconds * 14));
    if (counted !== before) moving = true;
    amount.textContent = formatMoney(counted);
    return moving;
  }

  // --- the words that change -----------------------------------------------------------
  function drawRows() {
    const question = meter?.ledger.current;
    const lines = question ? [...question.lines.values()] : [];
    for (const [agent, { row, small, money, note }] of rows) {
      const line = lines.find((item) => item.agent === agent);
      const cost = line ? line.money + line.live : 0;
      money.textContent = formatMoney(cost);
      row.className = [line?.active ? "busy" : "", cost ? "spent" : "", line?.stopped ? "cut" : ""].join(" ").trim();
      small.textContent = line?.stopped ? "stopped" : line?.active && note === "another site" ? "another site, on your key" : note;
    }
  }

  function say(strong, words) {
    state.replaceChildren(...(strong ? [Object.assign(document.createElement("strong"), { textContent: strong })] : []), words);
    tall = total.offsetHeight;
  }

  function showLimit() {
    tag.firstElementChild.textContent = limit === null ? "A limit of" : "Your limit";
    limitText.textContent = formatLimit((limit ?? 5) * CENT);
    tag.lastChild.nodeType === 3 && tag.lastChild.remove();
    if (limit === null) tag.append(" would stop here");
  }

  // --- one question --------------------------------------------------------------------
  async function ask() {
    if (ending) { ending.halted = true; await running; }
    const run = { halted: false };
    ending = run;
    phase = "running";
    plates = [];
    ghosts = [];
    counted = 0;
    ghostTag.classList.remove("on");
    button.textContent = "Asking…";
    say("", "Each plate is one call to the AI model. Its thickness is what it cost.");
    showLimit();
    meter = createMeter({ page: window, limit, book: new PriceBook({ copy: { date: "2026-12-26", models: PRICES } }), standIns: standIns({ pace, wait: calm() ? 0 : 150 }) });
    const mine = meter;
    let partnerCalls = 0;

    function pace(body) {
      if (run.halted) throw new Error("This simulation was started again.");
      if (calm()) return 0;
      if (!String(body.messages[0].content).startsWith("You are the assistant of Boat")) return 15;
      return Math.max(limit === null ? 6 : 14, 27 - partnerCalls * 2.4);
    }

    const colours = new Map();
    mine.ledger.on(({ kind, hold, question }) => {
      if (kind === "start") {
        for (const [key, colour] of coloursOf([...question.lines.values()])) colours.set(key, colour);
        const line = [...question.lines.values()].find((item) => item.agent === hold.asker.agent && item.site === hold.asker.site);
        if (hold.asker.partner) partnerCalls += 1;
        plates.push({ hold, money: hold.live, shown: 0, glow: 1, live: true, colour: colours.get(line.key) });
      }
      const plate = hold && plates.find((item) => item.hold === hold);
      if (plate && kind === "live") plate.money = hold.live;
      if (plate && kind === "settle") { plate.money = hold.cost; plate.live = false; }
      if (kind === "stop" && phase !== "stopped") {
        phase = "stopped";
        glass.flash = 0.65;
        const cut = plates.filter((item) => item.hold.asker.partner);
        const rest = wentTo.slice(cut.length - (cut.at(-1)?.hold.cut ? 1 : 0));
        if (cut.at(-1)?.hold.cut) rest[0] = Math.max(0.05, rest[0] - cut.at(-1).money / CENT);
        ghosts = rest.slice(0, 5).map((cents) => ({ height: cents * UNIT, shown: 0, wait: 0.16 }));
        say("Stopped at your limit.", "Boat Trips wanted to go on. Now Planner answers with what it has.");
        ghostTag.textContent = `With no limit it goes on to ${formatMoney(recorded.unlimited.spent * CENT)}.`;
        ghostTag.classList.add("on");
      }
      drawRows();
      wake();
    });

    const engine = new Engine({ originUrl: HOME });
    engine.onConsent = async () => { if (!calm()) await new Promise((resolve) => setTimeout(resolve, 420)); return "allow"; };
    mine.watch(engine.trace);
    running = engine.runTurn(QUESTION).then(() => true, (error) => { if (!run.halted) console.error("The simulation stopped", error); return false; });
    wake();
    const answered = await running;
    mine.remove();
    if (run.halted) return;
    ending = null;
    button.textContent = "Ask again";
    const receipt = mine.receipt();
    const spent = formatMoney(mine.ledger.current.spent);
    if (receipt.stopped) say("Stopped at your limit.", answered ? "You still get an answer: a little was kept back for it." : "");
    else if (limit === null) say("Nobody said stop.", `${receipt.calls} calls for one question. Boat Trips kept reading its timetable again.`);
    else say("Answered.", "");
    heard.textContent = `Simulation finished. One question cost ${spent}${receipt.stopped ? `. ${niceName(receipt.stopped.who)}, from another site, was stopped at your limit of ${formatLimit(limit * CENT)}` : ""}.`;
    phase = receipt.stopped ? "stopped" : "done";
    drawRows();
    wake();
    onRun?.({ limit, spent: receipt.spent_cents, steps: plates.map(({ hold, money }) => [hold.asker.agent, money / CENT]), lines: receipt.lines });
  }

  button.addEventListener("click", ask);
  $("demo-limits").addEventListener("change", (event) => {
    limit = event.target.value === "none" ? null : Number(event.target.value);
    ask();
  });
  showLimit();
  wake();
  setTimeout(() => { if (phase === "idle") ask(); }, calm() ? 0 : 900);
}

// The meter in front of the official runtime, unchanged, with two sites and a simulated
// provider. This is the same code and the same world as the simulation on the page.

import test from "node:test";
import assert from "node:assert/strict";
import { CENT } from "../site/lib/money.js";
import { createMeter, receiptText } from "../site/meter/src/meter.js";
import { PriceBook } from "../site/meter/src/pricebook.js";
import { SNAPSHOT } from "../site/meter/src/snapshot.js";
import { HOME, MODEL, PROVIDER, QUESTION, standIns } from "../site/demo/world.js";

globalThis.window ??= globalThis;
globalThis.location ??= new URL("https://this-page.example/");
const { Engine } = await import("../site/runtime/engine.js");

async function ask({ limit, consent = async () => "allow", options = {}, watch = true, engineOptions = {} }) {
  const meter = createMeter({ page: globalThis, limit, book: new PriceBook({ copy: SNAPSHOT }), standIns: standIns(options) });
  const events = [];
  meter.ledger.on((event) => events.push(event));
  try {
    const engine = new Engine({ originUrl: HOME, ...engineOptions });
    engine.onConsent = consent;
    if (watch) meter.watch(engine.trace);
    const result = await engine.runTurn(QUESTION);
    return { meter, engine, events, text: result.text, receipt: meter.receipt() };
  } finally { meter.remove(); }
}

test("with a limit, the partner that keeps going is cut off and the visitor still gets an answer", async () => {
  const { receipt, text, meter } = await ask({ limit: 5 });
  assert.ok(receipt.spent_cents <= 5, `${receipt.spent_cents}¢`);
  assert.ok(receipt.spent_cents > 4.6, `and close to it: ${receipt.spent_cents}¢`);
  assert.deepEqual(receipt.stopped, { who: "boat_trips", site: "boat-trips.example", partner: true });
  assert.match(text, /\*\*Morning\.\*\*/);
  assert.match(text, /Boat Trips did not finish/);
  assert.deepEqual(receipt.lines.map(({ agent, site, partner, front }) => [agent, site, partner, front]), [
    ["planner", "harbour-day.example", false, true],
    ["weather", "harbour-day.example", false, false],
    ["food_finder", "harbour-day.example", false, false],
    ["boat_trips", "boat-trips.example", true, false],
  ]);
  const sum = receipt.lines.reduce((total, line) => total + line.cents, 0);
  assert.ok(Math.abs(sum - receipt.spent_cents) < 1e-5, "the lines add up to the total");
  assert.equal(receipt.simulated, true);
  assert.match(receiptText(meter.ledger.receipt(), meter.book), /SIMULATION/);
});

test("without a limit the same question goes on, and costs several times as much", async () => {
  const { receipt } = await ask({ limit: null });
  assert.ok(receipt.spent_cents > 12, `${receipt.spent_cents}¢`);
  assert.equal(receipt.stopped, null);
});

test("at every limit, the total stays under it", async () => {
  for (const limit of [0.05, 0.2, 0.5, 1, 1.5, 2, 3, 4, 7.5, 10, 15]) {
    let seen;
    try { seen = await ask({ limit }); } catch (error) { assert.match(error.message, /Stopped at your limit|Not started/); continue; }
    assert.ok(seen.receipt.spent_cents <= limit, `${seen.receipt.spent_cents}¢ of ${limit}¢`);
    assert.equal(seen.meter.ledger.held(seen.meter.ledger.current), 0);
  }
});

test("a visitor who says no to the partner pays nothing for it", async () => {
  const asked = [];
  const { receipt, text } = await ask({ limit: 5, consent: async (info) => { asked.push(info.peerOrigin); return "decline"; } });
  assert.deepEqual(asked, ["boat-trips.example"]);
  assert.ok(!receipt.lines.some((line) => line.partner));
  assert.ok(text.length > 100);
});

test("a second question starts a new bill", async () => {
  const meter = createMeter({ page: globalThis, limit: 5, book: new PriceBook({ copy: SNAPSHOT }), standIns: standIns() });
  try {
    const engine = new Engine({ originUrl: HOME });
    meter.watch(engine.trace);
    await engine.runTurn(QUESTION);
    await engine.runTurn("And if it rains?");
    const receipts = meter.receipts();
    assert.equal(receipts.length, 2);
    assert.ok(receipts.every((receipt) => receipt.spent_cents > 0 && receipt.spent_cents <= 5));
  } finally { meter.remove(); }
});

test("two agents that work at the same time never pass the limit together", async () => {
  let worst = 0;
  const meter = createMeter({ page: globalThis, limit: 0.6, book: new PriceBook({ copy: SNAPSHOT }), standIns: standIns({ pace: () => 1 }) });
  meter.ledger.on(() => { const { current } = meter.ledger; worst = Math.max(worst, current.spent + meter.ledger.held(current)); });
  try {
    const engine = new Engine({ originUrl: HOME });
    meter.watch(engine.trace);
    await engine.runTurn(QUESTION).catch(() => {});
    assert.ok(worst > 0 && worst <= 0.6 * CENT, `${worst / CENT}¢`);
  } finally { meter.remove(); }
});

test("a meter with stand-ins leaves every other address alone", async () => {
  const before = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url) => { seen.push(String(url)); return new Response("{}"); };
  const meter = createMeter({ page: globalThis, limit: 5, book: new PriceBook({ copy: SNAPSHOT }), standIns: standIns() });
  try {
    await fetch("https://elsewhere.example/v1/chat/completions", { method: "POST", body: "{}" });
    assert.deepEqual(seen, ["https://elsewhere.example/v1/chat/completions"]);
    assert.equal(meter.receipt(), null);
  } finally { meter.remove(); globalThis.fetch = before; }
});

test("receipts hold no words from the conversation", async () => {
  const { meter, receipt } = await ask({ limit: 5 });
  const everything = JSON.stringify([receipt, meter.receiptText(), [...meter.gate.memory]]);
  for (const words of ["by the sea", "seals", "net loft", "timetable again", "Saturday"]) assert.ok(!everything.includes(words), words);
  assert.equal(PROVIDER.startsWith("https://model.example"), true);
  assert.equal(meter.book.found.get(MODEL).id, MODEL);
});

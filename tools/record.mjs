// Runs the simulated question from the top of the page in the official runtime, once with
// a 5 cent limit and once without one, and keeps the cost of every step. The page uses it
// for "what would have come next", and before the first run has finished.

import { CENT, formatMoney } from "../site/lib/money.js";
import { describeSite, priceQuestion } from "../site/lib/pricecheck.js";
import { readSite } from "../site/lib/reader.js";
import { createMeter } from "../site/meter/src/meter.js";
import { PriceBook } from "../site/meter/src/pricebook.js";
import { HOME, MODEL, PARTNER_SITE, QUESTION, standIns } from "../site/demo/world.js";

export async function record(models) {
  globalThis.window ??= globalThis;
  globalThis.location ??= new URL("https://this-page.example/");
  const { Engine } = await import("../site/runtime/engine.js");
  const copy = { date: "", models: { [MODEL]: models[MODEL] } };
  const run = async (limit) => {
    const meter = createMeter({ page: globalThis, limit, book: new PriceBook({ copy }), standIns: standIns() });
    const steps = [];
    meter.ledger.on(({ kind, hold }) => { if (kind === "settle") steps.push([hold.asker.agent, cents(hold.cost), ...(hold.cut ? ["cut"] : [])]); });
    try {
      const engine = new Engine({ originUrl: HOME });
      engine.onConsent = async () => "allow";
      meter.watch(engine.trace);
      await engine.runTurn(QUESTION);
      const { spent_cents, lines } = meter.receipt();
      return { spent: spent_cents, steps, lines: lines.map(({ agent, site, partner, front, calls, input, output, cents: money, stopped }) => ({ agent, site, partner, front, calls, input, output, cents: money, stopped })) };
    } finally { meter.remove(); }
  };
  // The same price check as for any other site, on the two made-up ones.
  const world = standIns();
  const files = (url) => Object.entries(world).find(([prefix]) => String(url).startsWith(prefix))[1](url);
  const typical = async (site) => cents(priceQuestion(describeSite(await readSite(site, { fetch: files })), models[MODEL]).typical.middle);
  return { model: MODEL, expected: { own: await typical(HOME), partner: await typical(PARTNER_SITE) }, limited: { limit: 5, ...(await run(5)) }, unlimited: await run(null) };
}

const cents = (pico) => Math.round((pico / CENT) * 1e4) / 1e4;

if (process.argv[1]?.endsWith("record.mjs")) {
  const { readFileSync } = await import("node:fs");
  const { models } = JSON.parse(readFileSync(new URL("../site/prices/models.json", import.meta.url), "utf8"));
  const made = await record(models);
  console.log(JSON.stringify(made, null, 1).slice(0, 1500), "\n", formatMoney(made.unlimited.spent * CENT));
}

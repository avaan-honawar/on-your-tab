// Saves a dated copy of model prices, for when the live list cannot be reached.
//
//   node tools/prices.mjs [api.json]     then: node tools/build.mjs
//
// The live prices on the page come from OpenRouter's public API. The copy that ships with
// this project comes from models.dev, an open price database under the MIT licence
// (https://github.com/sst/models.dev), from its entries for OpenRouter.

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const SOURCE = "https://models.dev/api.json";

/** Dollars for a million tokens, as whole picodollars for one. */
const pico = (dollars) => (typeof dollars === "number" && Number.isFinite(dollars) && dollars >= 0 ? Math.round(dollars * 1e6) : null);
const whole = (value) => (Number.isSafeInteger(value) && value > 0 ? value : null);

function rates(cost) {
  const [input, output] = [pico(cost?.input), pico(cost?.output)];
  if (input === null || output === null) return null;
  return { input, output, cacheRead: pico(cost.cache_read) ?? input, cacheWrite: Math.max(input, pico(cost.cache_write) ?? 0) };
}

export function fromModelsDev(json) {
  const table = {};
  for (const [id, model] of Object.entries(json?.openrouter?.models || {})) {
    const base = rates(model.cost);
    if (!base || id.length > 200) continue;
    const tiers = (Array.isArray(model.cost.tiers) ? model.cost.tiers : [])
      .map((tier) => ({ above: whole(tier.tier?.size), ...rates({ ...model.cost, ...tier }) }))
      .filter(({ above, input }) => above && input !== undefined)
      .sort((a, b) => a.above - b.above);
    // The database says which models can think, not which do so unasked. The price check
    // then counts the thinking, so it errs on the high side.
    table[id] = { ...base, perCall: 0, maxOutput: whole(model.limit?.output), thinks: model.reasoning === true, ...(tiers.length ? { tiers } : {}) };
  }
  return table;
}

if (process.argv[1]?.endsWith("prices.mjs")) {
  const text = process.argv[2] ? readFileSync(process.argv[2], "utf8") : await (await fetch(SOURCE, { headers: { Accept: "application/json" } })).text();
  const models = fromModelsDev(JSON.parse(text));
  if (Object.keys(models).length < 100) throw new Error("That does not look like the whole list, so nothing was saved.");
  writeFileSync(new URL("../site/prices/models.json", import.meta.url), `${JSON.stringify({
    about: "Model prices in picodollars (1e-12 US dollars) per token, for OpenRouter, from the open database models.dev (MIT licence). A copy for when the live list cannot be reached.",
    source: SOURCE, date: new Date().toISOString().slice(0, 10), sha256: createHash("sha256").update(text).digest("hex"), models,
  })}\n`);
  console.log(`${Object.keys(models).length} model prices saved`);
}

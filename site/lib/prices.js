// What a model costs, from a public price list.
//
// The list is OpenRouter's (https://openrouter.ai/api/v1/models): no key, open to any web
// page. OpenRouter says it passes the providers' own prices through without a markup. A
// different provider may still charge something else, so every match says how it was made.

import { picoFromDollars } from "./money.js";

export const LIST_URL = "https://openrouter.ai/api/v1/models";

const whole = (value) => (Number.isSafeInteger(value) && value > 0 ? value : null);

function rates(raw) {
  const input = picoFromDollars(raw?.prompt);
  const output = picoFromDollars(raw?.completion);
  if (input === null || output === null) return null;
  return {
    input,
    output,
    // Reading a stored prompt is usually cheaper, storing one can cost more.
    cacheRead: picoFromDollars(raw.input_cache_read) ?? input,
    cacheWrite: Math.max(input, picoFromDollars(raw.input_cache_write) ?? 0),
  };
}

function dearer(a, b) {
  return {
    input: Math.max(a.input, b.input), output: Math.max(a.output, b.output),
    cacheRead: Math.max(a.cacheRead, b.cacheRead), cacheWrite: Math.max(a.cacheWrite, b.cacheWrite),
  };
}

/**
 * Turn the public list into a small table, model id to price. Models without a usable
 * price are left out. Prices are picodollars per token.
 */
export function readPriceList(json) {
  const table = {};
  for (const model of Array.isArray(json?.data) ? json.data : []) {
    if (typeof model?.id !== "string" || model.id.length > 200) continue;
    let base = rates(model.pricing);
    if (!base) continue;
    const tiers = [];
    for (const rule of Array.isArray(model.pricing.overrides) ? model.pricing.overrides : []) {
      const special = rates({ ...model.pricing, ...rule });
      if (!special) continue;
      // Long prompts can cost more per token. Some models also change price by the hour:
      // for those the dearer hour counts, so a limit holds at any time of day.
      if (whole(rule.min_prompt_tokens)) tiers.push({ above: rule.min_prompt_tokens, ...special });
      else base = dearer(base, special);
    }
    tiers.sort((a, b) => a.above - b.above);
    table[model.id] = {
      ...base,
      perCall: picoFromDollars(model.pricing.request) ?? 0,
      maxOutput: whole(model.top_provider?.max_completion_tokens),
      thinks: model.reasoning?.default_enabled === true || model.reasoning?.mandatory === true,
      ...(tiers.length ? { tiers } : {}),
    };
  }
  return table;
}

// --- finding a model ---------------------------------------------------------------

// Who a provider's bare model names belong to.
const HOUSE = {
  "api.openai.com": "openai", "api.anthropic.com": "anthropic", "generativelanguage.googleapis.com": "google",
  "api.mistral.ai": "mistralai", "api.deepseek.com": "deepseek", "api.x.ai": "x-ai", "api.moonshot.ai": "moonshotai",
};
// The same maker under another name.
const MAKER = { alibaba: "qwen", dashscope: "qwen", meta: "meta-llama", mistral: "mistralai", moonshot: "moonshotai", xai: "x-ai", zai: "z-ai", zhipu: "z-ai", gemini: "google", vertex_ai: "google" };
const BARE = [[/^(gpt|o\d|chatgpt|codex)/, "openai"], [/^claude/, "anthropic"], [/^gem(ini|ma)/, "google"], [/^qwen/, "qwen"], [/^(mistral|ministral|codestral|devstral)/, "mistralai"], [/^deepseek/, "deepseek"], [/^grok/, "x-ai"], [/^kimi/, "moonshotai"], [/^glm/, "z-ai"], [/^llama/, "meta-llama"]];

const plain = (id) => id.toLowerCase().replace(/[-_](\d{8}|\d{4}-\d{2}-\d{2}|latest|preview)$/, "").replace(/[._]/g, "-");

/** True for an address on the visitor's own computer. */
export function isOwnComputer(address) {
  try {
    const host = new URL(address).hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host.endsWith(".localhost");
  } catch { return false; }
}

/**
 * Find a model's price. `how` says how sure the match is:
 *   listed   the visitor uses OpenRouter, and this is its price
 *   matched  the same model, at OpenRouter's price, used through another provider
 *   own      the model runs on the visitor's own computer, so it costs no money
 * Returns null when no price can be found. It never guesses a price.
 */
export function findPrice(table, model, address = "") {
  const wanted = String(model || "").trim().replace(/^models\//, "");
  if (!wanted) return null;
  let host = "";
  try { host = new URL(address).hostname; } catch { /* no address given */ }
  if (isOwnComputer(address)) {
    return { id: wanted, how: "own", price: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, perCall: 0, maxOutput: null, thinks: false } };
  }
  const own = (id) => (Object.hasOwn(table, id) ? id : null);
  const how = host === "openrouter.ai" ? "listed" : "matched";
  const direct = own(wanted);
  if (direct) return { id: direct, how, price: table[direct] };

  const slash = wanted.indexOf("/");
  const name = slash < 0 ? wanted : wanted.slice(slash + 1);
  const maker = slash < 0
    ? HOUSE[host] || BARE.find(([pattern]) => pattern.test(name.toLowerCase()))?.[1]
    : MAKER[wanted.slice(0, slash).toLowerCase()] || wanted.slice(0, slash).toLowerCase();
  if (!maker) return null;
  const guess = own(`${maker}/${name}`);
  if (guess) return { id: guess, how, price: table[guess] };
  // The same name written another way, such as claude-sonnet-4-6 for claude-sonnet-4.6.
  // Two different answers would be a guess, so only a single one counts.
  const target = plain(`${maker}/${name}`);
  const close = Object.keys(table).filter((id) => plain(id) === target);
  return close.length === 1 ? { id: close[0], how, price: table[close[0]] } : null;
}

// --- arithmetic --------------------------------------------------------------------

function ratesFor(price, inputTokens) {
  let chosen = price;
  for (const tier of price.tiers || []) if (inputTokens >= tier.above) chosen = tier;
  return chosen;
}

/** The price of tokens that were used. Every figure is a whole number of tokens. */
export function costOf(price, { input = 0, output = 0, cached = 0, stored = 0 }) {
  const rate = ratesFor(price, input);
  const fromStore = Math.min(cached, input);
  const toStore = Math.min(stored, input - fromStore);
  return (input - fromStore - toStore) * rate.input + fromStore * rate.cacheRead
    + toStore * rate.cacheWrite + output * rate.output + (price.perCall || 0);
}

/** The most that a request of up to this many input tokens can cost to send. */
export function mostForInput(price, inputTokens) {
  let dearest = 0;
  for (const rate of [price, ...(price.tiers || []).filter((tier) => inputTokens >= tier.above)]) {
    dearest = Math.max(dearest, rate.input, rate.cacheWrite, rate.cacheRead);
  }
  return inputTokens * dearest + (price.perCall || 0);
}

/** The most one output token can cost after up to this many input tokens. */
export function mostPerOutputToken(price, inputTokens) {
  let dearest = price.output;
  for (const tier of price.tiers || []) if (inputTokens >= tier.above) dearest = Math.max(dearest, tier.output);
  return dearest;
}

const count = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : null);

/**
 * Read the token count a provider sent back. Returns null when it sent none, or one that
 * cannot be true, such as zero tokens for a request that had text in it.
 */
export function readUsage(raw) {
  if (!raw || typeof raw !== "object") return null;
  const input = count(raw.prompt_tokens ?? raw.input_tokens);
  let output = count(raw.completion_tokens ?? raw.output_tokens);
  if (!input || output === null) return null;
  // Some providers count thinking only in the total.
  const total = count(raw.total_tokens);
  if (total !== null && total > input + output) output = total - input;
  const detail = raw.prompt_tokens_details || raw.input_tokens_details || {};
  return {
    input,
    output,
    cached: Math.min(count(detail.cached_tokens) ?? 0, input),
    stored: Math.min(count(detail.cache_write_tokens) ?? 0, input),
    ...readCharge(raw),
  };
}

/**
 * What the provider says it charged, when it says so. `exact` means that is all of it.
 *  - Otari sends "cost_usd", the amount it billed, as text with six decimals.
 *  - OpenRouter sends "cost". When the visitor linked a provider key of their own there,
 *    that is only OpenRouter's fee, and the provider's charge is sent beside it.
 */
function readCharge(raw) {
  const money = (value) => {
    const dollars = typeof value === "string" && /^\d{1,9}(\.\d{1,12})?$/.test(value) ? Number(value) : value;
    return typeof dollars === "number" && dollars >= 0 && dollars < 1e6 ? picoFromDollars(dollars) : null;
  };
  const billed = money(raw.cost_usd);
  if (billed !== null) return { charged: billed, exact: true };
  const fee = money(raw.cost);
  const upstream = money(raw.cost_details?.upstream_inference_cost);
  if (fee !== null && raw.is_byok === true && upstream) return { charged: fee + upstream, exact: true };
  return { charged: fee, exact: fee !== null && raw.is_byok === false };
}

/** The same price at a provider that charges this many times the public one. */
export function markedUp(price, times) {
  const up = (rates) => Object.fromEntries(Object.entries(rates).map(([key, value]) => [key, ["input", "output", "cacheRead", "cacheWrite", "perCall"].includes(key) ? Math.ceil((value || 0) * times) : value]));
  return { ...up(price), tiers: (price.tiers || []).map(up) };
}

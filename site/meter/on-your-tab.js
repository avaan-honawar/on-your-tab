/*! On Your Tab: a money meter for agentic websites. MIT licence, (c) 2026 Avaan Honawar.
 * Made from site/meter/src by tools/build.mjs. Change those files, not this one.
 * Its saved prices are from models.dev, MIT licence, (c) 2025 models.dev. */
(() => {
"use strict";
// ----- lib/money.js -----
const money = (() => {
// Money, counted in whole picodollars.
//
// One US dollar is 1,000,000,000,000 picodollars. Model prices are fractions of a
// millionth of a dollar per token, so ordinary decimal arithmetic would drift. Whole
// numbers do not: sums stay exact up to about $9,000, which is far above any limit here.

const DOLLAR = 1e12;
const CENT = 1e10;

const DECIMAL = /^(\d{1,15})(?:\.(\d{1,40}))?(?:[eE]([+-]?\d{1,2}))?$/;

/**
 * Read a price in dollars, such as "0.00000015", as whole picodollars.
 * Anything finer than a picodollar is rounded up, so a price is never understated.
 * Returns null for anything that is not a plain, non-negative number. Some price lists
 * use "-1" for "it depends", and that must not turn into a discount.
 */
function picoFromDollars(value) {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0) return null;
    value = String(value);
  }
  if (typeof value !== "string") return null;
  const match = DECIMAL.exec(value.trim());
  if (!match) return null;
  const [, whole, fraction = "", exponent = "0"] = match;
  const digits = BigInt(whole + fraction);
  const shift = 12 + Number(exponent) - fraction.length;
  let pico;
  if (shift >= 0) pico = digits * 10n ** BigInt(shift);
  else {
    const unit = 10n ** BigInt(-shift);
    pico = (digits + unit - 1n) / unit;
  }
  return pico <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(pico) : null;
}

/** Cents, as typed by a person, to whole picodollars. Returns null if it is not a usable amount. */
function picoFromCents(cents) {
  const number = typeof cents === "string" ? Number(cents.trim() || NaN) : cents;
  if (typeof number !== "number" || !Number.isFinite(number) || number < 0) return null;
  const pico = Math.round(number * CENT);
  return Number.isSafeInteger(pico) ? pico : null;
}

/**
 * Money for people: "0.42¢", "12.4¢", "$1.24", "$1,240".
 * A real amount too small to show is "<0.01¢", never "0¢".
 */
function formatMoney(pico) {
  if (typeof pico !== "number" || Number.isNaN(pico)) return "unknown";
  if (pico === Infinity) return "no upper bound";
  if (pico <= 0) return "0¢";
  const cents = pico / CENT;
  if (cents < 0.01) return "<0.01¢";
  if (cents < 9.995) return `${cents.toFixed(2)}¢`;
  if (cents < 99.95) return `${cents.toFixed(1)}¢`;
  const dollars = cents / 100;
  if (dollars < 100) return `$${dollars.toFixed(2)}`;
  return `$${Math.round(dollars).toLocaleString("en-US")}`;
}

/** An estimate, with no more digits than it deserves: "0.29¢", "2.1¢", "58¢", "$1.80". */
function formatEstimate(pico) {
  if (!Number.isFinite(pico) || pico < CENT / 100) return formatMoney(pico);
  const cents = Number((pico / CENT).toPrecision(2));
  if (cents >= 100) return cents >= 10_000 ? `$${(cents / 100).toLocaleString("en-US")}` : `$${(cents / 100).toFixed(2)}`;
  return `${cents < 1 ? cents.toFixed(cents < 0.1 ? 3 : 2).replace(/^(0\.0\d)0$/, "$1") : cents}¢`;
}

/** A limit, without trailing zeros: "2¢", "2.5¢", "$1". */
function formatLimit(pico) {
  const cents = pico / CENT;
  if (cents >= 100) return `$${Number((cents / 100).toFixed(2))}`;
  return `${Number(cents.toFixed(2))}¢`;
}
return { DOLLAR, CENT, picoFromDollars, picoFromCents, formatMoney, formatEstimate, formatLimit };
})();

// ----- lib/prices.js -----
const prices = (() => {
// What a model costs, from a public price list.
//
// The list is OpenRouter's (https://openrouter.ai/api/v1/models): no key, open to any web
// page. OpenRouter says it passes the providers' own prices through without a markup. A
// different provider may still charge something else, so every match says how it was made.

const { picoFromDollars } = money;

const LIST_URL = "https://openrouter.ai/api/v1/models";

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
function readPriceList(json) {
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
function isOwnComputer(address) {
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
function findPrice(table, model, address = "") {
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
function costOf(price, { input = 0, output = 0, cached = 0, stored = 0 }) {
  const rate = ratesFor(price, input);
  const fromStore = Math.min(cached, input);
  const toStore = Math.min(stored, input - fromStore);
  return (input - fromStore - toStore) * rate.input + fromStore * rate.cacheRead
    + toStore * rate.cacheWrite + output * rate.output + (price.perCall || 0);
}

/** The most that a request of up to this many input tokens can cost to send. */
function mostForInput(price, inputTokens) {
  let dearest = 0;
  for (const rate of [price, ...(price.tiers || []).filter((tier) => inputTokens >= tier.above)]) {
    dearest = Math.max(dearest, rate.input, rate.cacheWrite, rate.cacheRead);
  }
  return inputTokens * dearest + (price.perCall || 0);
}

/** The most one output token can cost after up to this many input tokens. */
function mostPerOutputToken(price, inputTokens) {
  let dearest = price.output;
  for (const tier of price.tiers || []) if (inputTokens >= tier.above) dearest = Math.max(dearest, tier.output);
  return dearest;
}

const count = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : null);

/**
 * Read the token count a provider sent back. Returns null when it sent none, or one that
 * cannot be true, such as zero tokens for a request that had text in it.
 */
function readUsage(raw) {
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
function markedUp(price, times) {
  const up = (rates) => Object.fromEntries(Object.entries(rates).map(([key, value]) => [key, ["input", "output", "cacheRead", "cacheWrite", "perCall"].includes(key) ? Math.ceil((value || 0) * times) : value]));
  return { ...up(price), tiers: (price.tiers || []).map(up) };
}
return { LIST_URL, readPriceList, isOwnComputer, findPrice, costOf, mostForInput, mostPerOutputToken, readUsage, markedUp };
})();

// ----- meter/src/ledger.js -----
const ledger = (() => {
// The ledger: what each question has cost, and whether the next step may start.
//
// The rule is simple. Before a model call is sent, enough money for the worst it could
// cost is set aside. If that much is not left, the call is not sent. When the reply is
// complete, the real cost is written down and the rest is released. Several calls can run
// at once, so money that is set aside counts as gone until it is released.

const { formatLimit, formatMoney } = money;
const { costOf, mostForInput, mostPerOutputToken } = prices;

const RULES = {
  longestReply: 16_384, // tokens a single reply may reserve, unless the site asked for less
  shortestReply: 48, // not worth starting a reply that would be cut before this
  roomyReply: 1024, // with other calls running, wait for their money rather than accept less
  growth: 700, // tokens the front agent's last request may grow by before it answers
  lastAnswer: 350, // tokens kept so the site's own agent can still answer
  mostKept: 0.3, // but never more than this share of the limit
};

/** Thrown instead of sending a model call. The message is written for the visitor. */
class LimitReached extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = "LimitReached";
    Object.assign(this, details);
  }
}

function newQuestion(id, limit) {
  return { id, limit, startedAt: Date.now(), endedAt: null, spent: 0, holds: new Set(), lines: new Map(), front: null, stopped: null, calls: 0, overrun: 0 };
}

class Ledger {
  constructor({ limit = Infinity, rules = {} } = {}) {
    this.rules = { ...RULES, ...rules };
    this.questions = [];
    this.current = null;
    this.listeners = new Set();
    this.waiting = new Set();
    this.setLimit(limit);
  }

  // --- the limit ---------------------------------------------------------------------

  /** The most one question may cost, in picodollars. Infinity means no limit. */
  setLimit(limit) {
    if (typeof limit !== "number" || Number.isNaN(limit) || limit < 0) throw new TypeError("A limit is an amount of money, zero or more.");
    this.limit = limit;
    if (this.current && !this.current.endedAt) this.current.limit = limit;
    this.wake();
    this.tell("limit");
  }

  // --- questions ---------------------------------------------------------------------

  /** The question with this id, started now if it is new. */
  question(id, { simulated = false } = {}) {
    let found = this.questions.find((question) => question.id === id);
    if (found && simulated) found.simulated = true;
    if (!found) {
      if (this.current && !this.current.endedAt) this.current.endedAt = Date.now();
      found = newQuestion(id, this.limit);
      found.simulated = simulated; // no AI model is called and no money is spent
      this.questions.push(found);
      while (this.questions.length > 30) this.questions.shift();
      this.current = found;
      this.tell("question");
    }
    return found;
  }

  held(question) {
    let sum = 0;
    for (const hold of question.holds) sum += hold.money;
    return sum;
  }

  /** What the visitor sees now: money spent, plus the running calls as they stand. */
  running(question = this.current) {
    if (!question) return 0;
    let sum = question.spent;
    for (const hold of question.holds) sum += hold.live;
    return Math.min(sum, Math.max(question.limit, question.spent));
  }

  /**
   * Money that only the site's own front agent may use, so that when a partner or a helper
   * is stopped, the visitor still gets an answer.
   */
  kept(question, asker) {
    if (asker.front || !question.front || question.limit === Infinity) return 0;
    const { price, next } = question.front;
    const input = next + this.rules.growth;
    const want = mostForInput(price, input) + this.rules.lastAnswer * mostPerOutputToken(price, input);
    return Math.min(want, Math.floor(question.limit * this.rules.mostKept));
  }

  /** Decide on one call: { go, reply, byMoney }, { wait } or { stop, needed, left }. */
  decide(question, { asker, price, inputMost, asked }) {
    if (question.limit === Infinity) return { go: true, reply: asked || Infinity, money: Infinity, byMoney: false };
    const inFlight = question.holds.size > 0;
    const each = mostPerOutputToken(price, inputMost);
    const sending = mostForInput(price, inputMost);
    const left = question.limit - question.spent - this.held(question) - this.kept(question, asker);
    // A free model needs no cap on its replies.
    if (each === 0 && left >= sending) return { go: true, reply: asked || Infinity, money: sending, byMoney: false };
    const want = Math.min(asked || Infinity, price.maxOutput || Infinity, this.rules.longestReply);
    const affordable = each > 0 ? Math.floor((left - sending) / each) : -1;
    const reply = Math.min(want, affordable);
    if (inFlight && reply < Math.min(want, this.rules.roomyReply)) return { wait: true };
    if (reply >= Math.min(want, this.rules.shortestReply)) return { go: true, reply, money: sending + reply * each, byMoney: affordable < want };
    return { stop: true, needed: sending + Math.min(want, this.rules.shortestReply) * each, left: Math.max(0, left) };
  }

  /**
   * Set money aside for one call. Resolves to the hold, waits while other calls have the
   * money, or throws LimitReached. Nothing between the decision and the hold can yield, so
   * two calls can never be given the same money.
   */
  async hold(question, request) {
    for (;;) {
      request.signal?.throwIfAborted?.();
      const decision = this.decide(question, request);
      if (decision.wait) {
        await this.change(request.signal);
        continue;
      }
      if (decision.stop) throw this.stop(question, request, decision);
      const { asker, price, list = price, seller = "", inputAbout } = request;
      const hold = { question, asker, price, list, seller, model: request.model, money: decision.money, reply: decision.reply, byMoney: decision.byMoney, live: 0, liveOutput: 0, inputAbout };
      question.holds.add(hold);
      question.calls += 1;
      const line = this.line(question, asker);
      line.calls += 1;
      line.active += 1;
      this.live(hold, 0);
      this.tell("start", { hold });
      return hold;
    }
  }

  /** Resolves when money is released or the limit changes, rejects if the caller gives up. */
  change(signal) {
    return new Promise((resolve, reject) => {
      const done = () => { this.waiting.delete(done); signal?.removeEventListener("abort", quit); resolve(); };
      const quit = () => { this.waiting.delete(done); reject(signal.reason); };
      this.waiting.add(done);
      signal?.addEventListener("abort", quit, { once: true });
    });
  }

  wake() {
    for (const done of [...this.waiting]) done();
  }

  /** Record who was stopped, and return the error that says so. */
  stop(question, { asker, model = "" }, { needed = 0, left = 0, midReply = false } = {}) {
    const line = this.line(question, asker);
    line.stopped = true;
    // The first stop is the one that matters: a later one only follows from it.
    question.stopped ??= { asker: line.key, who: line.agent, site: line.site, partner: line.partner, needed, left, midReply, at: question.spent, when: Date.now() };
    this.tell("stop");
    const limit = formatLimit(question.limit);
    let message = `Stopped at your limit of ${limit} a question. ${formatMoney(question.spent)} was spent, and `;
    message += midReply ? "this reply was cut off there." : "the next step could have gone over it.";
    if (question.spent === 0 && !midReply) message = `Not started. With ${model || "this model"}, the first step alone could cost up to ${formatMoney(needed)}, and your limit is ${limit} a question. Raise the limit or choose a cheaper model.`;
    return new LimitReached(`${message} (On Your Tab)`, { limit: question.limit, spent: question.spent, needed });
  }

  // --- while a call runs, and when it ends -------------------------------------------

  /** Show a running call: its request, plus the reply so far. Never more than was set aside. */
  live(hold, outputTokens) {
    if (!hold.question.holds.has(hold)) return;
    hold.liveOutput = outputTokens;
    hold.live = Math.min(hold.money, costOf(hold.price, { input: hold.inputAbout, output: outputTokens }));
    this.line(hold.question, hold.asker).live = this.liveOf(hold.question, hold.asker);
    this.tell("live", { hold });
  }

  liveOf(question, asker) {
    const key = lineKey(asker);
    let sum = 0;
    for (const hold of question.holds) if (lineKey(hold.asker) === key) sum += hold.live;
    return sum;
  }

  /**
   * Write down what a call really cost and release the rest.
   * usage: { input, output, cached, stored } in tokens, and { charged, exact } in money.
   * source: "provider" when the provider counted them, "estimate" when it did not. Null
   * usage means no charge.
   * With `cut`, the reply ran out of money part way: returns the error that says so.
   */
  settle(hold, usage, { source = "provider", cut = false } = {}) {
    const { question, asker, price } = hold;
    if (!question.holds.delete(hold)) return null;
    const line = this.line(question, asker);
    line.active -= 1;
    line.live = this.liveOf(question, asker);
    hold.cost = 0;
    hold.cut = cut;
    if (usage) {
      // What the provider says it billed is the truth. If that may be only part of the
      // bill, the public price is the least it can be.
      const money = usage.exact ? usage.charged : Math.max(costOf(hold.list, usage), usage.charged ?? costOf(price, usage));
      hold.cost = money;
      question.spent += money;
      line.money += money;
      line.input += usage.input;
      line.output += usage.output;
      line.cached += usage.cached || 0;
      if (source === "estimate") line.estimated += 1;
      if (money > hold.money) question.overrun = Math.max(question.overrun, money - hold.money);
      if (asker.front) question.front = { price, next: usage.input + usage.output };
    } else {
      line.refused += 1;
    }
    this.tell("settle", { hold });
    const stopped = cut ? this.stop(question, hold, { midReply: true }) : null;
    this.wake();
    return stopped;
  }

  line(question, asker) {
    const key = lineKey(asker);
    let line = question.lines.get(key);
    if (!line) {
      line = { key, agent: asker.agent, network: asker.network, site: asker.site, partner: Boolean(asker.partner), front: Boolean(asker.front), calls: 0, active: 0, refused: 0, estimated: 0, input: 0, output: 0, cached: 0, money: 0, live: 0, stopped: false };
      question.lines.set(key, line);
    }
    return line;
  }

  // --- receipts ----------------------------------------------------------------------

  /** A plain record of one question. It holds names and numbers, never what was said. */
  receipt(question = this.current) {
    if (!question) return null;
    return {
      question: this.questions.indexOf(question) + 1,
      started: new Date(question.startedAt).toISOString(),
      limit: question.limit === Infinity ? null : question.limit,
      spent: question.spent,
      calls: question.calls,
      simulated: Boolean(question.simulated),
      stopped: question.stopped ? { who: question.stopped.who, site: question.stopped.site, partner: question.stopped.partner } : null,
      estimated: [...question.lines.values()].some((line) => line.estimated > 0),
      lines: [...question.lines.values()].filter((line) => line.calls || line.stopped).map(({ agent, network, site, partner, front, calls, input, output, cached, money, estimated, refused, stopped }) => ({ agent, network, site, partner, front, calls, input, output, cached, money, estimated, refused, stopped })),
    };
  }

  on(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  tell(kind, detail = {}) {
    for (const listener of this.listeners) {
      try { listener({ kind, ledger: this, question: this.current, ...detail }); } catch (error) { console.error("On Your Tab: a listener failed", error); }
    }
  }
}

const lineKey = ({ site = "", network = "", agent = "" }) => JSON.stringify([site, network, agent]);
return { RULES, LimitReached, Ledger, lineKey };
})();

// ----- lib/tokens.js -----
const tokens = (() => {
// Counting tokens without the model's own tokenizer.
//
// Two different questions need two different answers:
//   estimateTokens()  about how many tokens is this? Used for prices shown to people.
//   mostTokens()      how many could it possibly be? Used to hold money before a call.
// The provider's own count replaces both as soon as it arrives.

const ENCODER = new TextEncoder();

/** The size of a text in UTF-8 bytes. */
function byteLength(text) {
  return ENCODER.encode(String(text ?? "")).length;
}

// One pass over the text: words (camelCase counts as two), digits, runs of spaces,
// line breaks, Chinese, Japanese and Korean, other scripts, then punctuation.
const PIECE = /[A-Z]?[a-z]+|[A-Z]+|\d+|[ \t]+|[\r\n]+|[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\uff00-\uffef]+|[^\x00-\x7f]+|[^\sA-Za-z\d]+/gu;

function tokensInPiece(piece) {
  const code = piece.charCodeAt(0);
  const length = piece.length;
  if ((code >= 97 && code <= 122) || (code >= 65 && code <= 90)) return length <= 9 ? 1 : Math.ceil(length / 7);
  if (code >= 48 && code <= 57) return Math.ceil(length / 3);
  if (code === 32 || code === 9) return length > 1 ? 1 : 0; // a single space joins the next word
  if (code === 10 || code === 13) return 1;
  if (code > 127) {
    const asian = (code >= 0x3040 && code <= 0x30ff) || (code >= 0x3400 && code <= 0x9fff)
      || (code >= 0xac00 && code <= 0xd7af) || code >= 0xff00;
    return Math.ceil(length * (asian ? 1 : 0.6));
  }
  return Math.ceil(length / 2); // punctuation, often two marks to a token in JSON
}

// How far real tokenizers sit from the middle figure. Checked in tests/tokens.test.mjs
// against counts from a real tokenizer, saved in tests/fixtures/token-counts.json.
const LOW = 0.8;
const HIGH = 1.4;

/** About how many tokens a text is: a middle figure and a range. */
function estimateTokens(text) {
  let middle = 0;
  for (const [piece] of String(text ?? "").matchAll(PIECE)) middle += tokensInPiece(piece);
  return { low: Math.floor(middle * LOW), middle, high: Math.ceil(middle * HIGH) };
}

// Providers wrap each message in a few marks of their own, and add a short instruction
// when tools are sent. These allowances sit on top of the text itself.
const PER_MESSAGE = 16;
const TOOLS_ALLOWANCE = 1000;
const PER_IMAGE = 6000;

/** Every piece of text the model will read in one message, joined for counting. */
function messageText(message) {
  const parts = [];
  const content = message?.content;
  if (typeof content === "string") parts.push(content);
  else if (Array.isArray(content)) {
    for (const part of content) parts.push(typeof part?.text === "string" ? part.text : JSON.stringify(part ?? ""));
  }
  if (message?.name) parts.push(String(message.name));
  if (message?.tool_call_id) parts.push(String(message.tool_call_id));
  if (message?.tool_calls) parts.push(JSON.stringify(message.tool_calls));
  return parts.join("\n");
}

function linkedImages(message) {
  if (!Array.isArray(message?.content)) return 0;
  return message.content.filter((part) => part?.type === "image_url" && !/^data:/.test(part.image_url?.url || "")).length;
}

/**
 * The most tokens a message can be. Current tokenizers work on bytes, or fall back to
 * them, so a text never has more tokens than bytes. That is a true ceiling, not a guess,
 * and it is about four times the usual count for English.
 */
function mostTokensInMessage(message) {
  return byteLength(messageText(message)) + PER_MESSAGE + linkedImages(message) * PER_IMAGE;
}

function mostTokensInTools(tools) {
  return tools?.length ? byteLength(JSON.stringify(tools)) + TOOLS_ALLOWANCE : 0;
}

/** About how many tokens a whole chat request is. */
function estimateRequest(body) {
  let middle = 0;
  for (const message of body?.messages || []) middle += estimateTokens(messageText(message)).middle + 4;
  if (body?.tools?.length) middle += estimateTokens(JSON.stringify(body.tools)).middle;
  return { low: Math.floor(middle * LOW), middle, high: Math.ceil(middle * HIGH) };
}
return { byteLength, LOW, HIGH, estimateTokens, PER_MESSAGE, TOOLS_ALLOWANCE, messageText, mostTokensInMessage, mostTokensInTools, estimateRequest };
})();

// ----- meter/src/who.js -----
const who = (() => {
// Who is asking? Finds the agent, network and site behind a model call.
//
// The official runtime writes each step to a trace, and the page can read it. Just before
// it sends a model call it opens a "model_call" entry, whose parents lead to the agent, to
// the partner site it belongs to, and to the visitor's question. Other runtimes have no
// such trace, so there the system prompt tells one agent from another.

const FRESH = 250; // milliseconds between the trace entry and the request

class Roster {
  constructor() {
    this.traces = new Set();
    this.strangers = new Map();
    this.count = 0;
  }

  /** Follow a runtime's trace. The official runtime's own is found without asking. */
  watch(trace) {
    if (trace?.events && trace?.spans) this.traces.add(trace);
  }

  /**
   * Must run in the same tick as the request, while the trace's last entry is still the
   * call being sent.
   */
  identify(body, endpoint, page = globalThis) {
    this.watch(page.__nsweb?.trace);
    let newest = null;
    for (const trace of this.traces) {
      const event = trace.events[trace.events.length - 1];
      if (event?.kind !== "model_call" || event.phase !== "start" || !sameAddress(event.endpoint, endpoint)) continue;
      if (performance.now() - event.t > FRESH) continue;
      if (!newest || event.t > newest.event.t) newest = { trace, event };
    }
    return newest ? fromTrace(newest.trace, newest.event) : this.stranger(body, page);
  }

  stranger(body, page) {
    const messages = Array.isArray(body?.messages) ? body.messages : [];
    const prompt = messages.find((message) => message?.role === "system" || message?.role === "developer")?.content;
    const print = fingerprint(typeof prompt === "string" ? prompt : JSON.stringify(prompt ?? ""));
    if (!this.strangers.has(print)) this.strangers.set(print, this.strangers.size + 1);
    const number = this.strangers.get(print);
    // The first agent seen is the one the visitor talks to. When its last message is the
    // visitor's, and not a tool's answer, a new question has started.
    const front = number === 1;
    if (front && messages[messages.length - 1]?.role === "user") this.count += 1;
    return { question: `page-${this.count}`, agent: front ? "assistant" : `agent ${number}`, network: "", site: page.location?.host || "this page", front, partner: false };
  }
}

function sameAddress(a, b) {
  if (a === b) return true;
  try { return new URL(a, globalThis.location?.href).href === b; } catch { return false; }
}

function fromTrace(trace, event) {
  let span = trace.spans.get(event.parent);
  const agent = span?.kind === "agent" ? span : null;
  let partner = null;
  let root = span;
  for (let hops = 0; span && hops < 200; hops++) {
    if (span.kind === "remote_call" && !partner) partner = span;
    root = span;
    span = trace.spans.get(span.parent);
  }
  return {
    question: `${root?.id || "run"}@${Math.round(root?.startedAt || 0)}`,
    agent: String(agent?.agent || "assistant"),
    network: String(agent?.network || ""),
    site: String(partner?.peerOrigin || agent?.origin || event.origin || ""),
    brand: partner?.brand ? String(partner.brand).slice(0, 60) : "",
    front: Boolean(agent?.isTopFrontMan),
    partner: Boolean(partner),
  };
}

/** A short, one-way fingerprint, for telling texts apart without keeping them. */
function fingerprint(text) {
  let a = 0x811c9dc5;
  let b = 0x1b873593;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 0x01000193);
    b = Math.imul(b + code, 0x85ebca6b) ^ (b >>> 13);
  }
  return `${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}-${text.length}`;
}
return { Roster, fingerprint };
})();

// ----- meter/src/gate.js -----
const gate = (() => {
// The gate: every model call the page makes passes through here.
//
// It replaces the page's fetch() with one that looks only at requests to a chat endpoint
// (".../chat/completions"). Everything else goes straight through, untouched. The
// visitor's key travels in the request's headers. This file never looks inside them: it
// hands the same headers object on, unopened.

const { PER_MESSAGE, byteLength, estimateRequest, estimateTokens, mostTokensInMessage, mostTokensInTools } = tokens;
const { costOf, markedUp, readUsage } = prices;
const { fingerprint } = who;

const CHAT = /\/chat\/completions\/?$/;
// How far past its cap a reply may run before the meter cuts the stream itself. Only
// matters for a provider that ignores the cap. The meter's count is an estimate, so a
// provider that keeps to the cap must not be cut by mistake.
const SLACK = 1.15;
// Otari rounds what it charged to a millionth of a dollar. Half of that, in picodollars.
const ROUNDING = 500_000;

class Gate {
  constructor({ ledger, roster, priceOf, only = null }) {
    this.ledger = ledger;
    this.roster = roster;
    this.priceOf = priceOf; // async (model, endpoint) => price or null
    this.only = only; // address prefixes this gate looks at, or null for every address
    this.standIns = new Map(); // address prefix -> function that answers instead of the network
    this.habits = new Map(); // host -> what its API accepts
    this.memory = new Map(); // fingerprint of a conversation -> what the provider counted
    this.texts = new Map(); // fingerprint of one message -> the most it can be, from those counts
    this.markups = new Map(); // provider and model -> how many times the public price it charges
    this.next = null;
  }

  /** Put the gate in front of a page's fetch(). Returns a function that takes it away. */
  install(page = globalThis) {
    const original = page.fetch;
    this.next = (input, init) => this.standInFor(input)?.(input, init) ?? original.call(page, input, init);
    const gated = (input, init) => this.pass(input, init);
    page.fetch = gated;
    return () => { if (page.fetch === gated) page.fetch = original; };
  }

  /** Answer an address on this page instead of on the network. For tests and simulations. */
  standIn(prefix, answer) {
    this.standIns.set(prefix, answer);
    return () => this.standIns.delete(prefix);
  }

  standInFor(input) {
    if (!this.standIns.size) return null;
    const address = addressOf(input);
    for (const [prefix, answer] of this.standIns) if (address.startsWith(prefix)) return answer;
    return null;
  }

  looksAt(address) {
    return !this.only || this.only.some((prefix) => address.startsWith(prefix));
  }

  pass(input, init) {
    const address = addressOf(input);
    const method = String(init?.method || (typeof input === "object" && input?.method) || "GET").toUpperCase();
    if (method !== "POST" || !CHAT.test(pathOf(address)) || !this.looksAt(address)) return this.next(input, init);
    return this.meter(address, input, init);
  }

  async meter(address, input, init = {}) {
    // Everything up to the first "await" runs before any other code on the page can, so
    // the runtime's trace still ends with this very call.
    const readable = typeof init.body === "string" ? init.body : null;
    let body = parse(readable);
    let asker = body ? this.roster.identify(body, address) : null;
    if (!body) {
      body = parse(await textOf(input, init));
      if (!body) throw new Error("On Your Tab could not read this request, so it was not sent. A limit only works when every call can be counted.");
      asker = this.roster.identify(body, address);
    }
    const signal = init.signal || (typeof input === "object" ? input?.signal : undefined);
    const { ledger } = this;
    const question = ledger.question(asker.question, { simulated: Boolean(this.standInFor(address)) });
    const price = await this.priceOf(body.model, address);
    if (!price) {
      if (question.limit !== Infinity) {
        ledger.tell("unpriced", { model: String(body.model || "") });
        throw new Error(`On Your Tab has no price for the model “${String(body.model || "").slice(0, 80)}”, so it cannot keep your limit. Nothing was sent. Enter the model's price in the meter, or turn the limit off.`);
      }
      ledger.tell("unpriced", { model: String(body.model || "") });
    }
    const size = this.sizeUp(address, body);
    const seller = `${hostOf(address)}\n${body.model}`;
    const list = price || FREE;
    const request = {
      asker, model: String(body.model || ""), list, price: this.markups.has(seller) ? markedUp(list, this.markups.get(seller)) : list, seller, signal,
      inputMost: size.most, inputAbout: size.about, asked: positive(body.max_completion_tokens) || positive(body.max_tokens),
    };
    const hold = await ledger.hold(question, request);
    try {
      const response = await this.send(address, input, init, body, hold);
      return await this.watch(response, body, hold, size);
    } catch (error) {
      // Nothing came back. A request that failed or was cancelled before a reply began is
      // counted as sent only when it was cancelled, because the provider may have started.
      ledger.settle(hold, signal?.aborted ? this.guess(body, 0) : null, { source: "estimate" });
      throw error;
    }
  }

  // --- how big is this request? --------------------------------------------------------

  /**
   * The most tokens the prompt can be, and about how many it is.
   *
   * No tokenizer makes more tokens than a text has bytes, so bytes are a ceiling that
   * holds for any text. It is also a high one: ordinary English has about four bytes to a
   * token. So wherever the provider has already counted something, its count is used:
   *  - An agent's next step sends the same messages again with a few more at the end. The
   *    provider counted those messages last time.
   *  - The first new message is usually the model's own last reply, counted as output.
   *  - A text that comes back unchanged, such as a page read twice, was counted before.
   * Only text that is really new is held at one token a byte.
   */
  sizeUp(address, body) {
    const messages = Array.isArray(body.messages) ? body.messages : [];
    let print = fingerprint(`${address}\n${body.model}\n${JSON.stringify(body.tools || [])}`);
    let known = { after: 0, input: mostTokensInTools(body.tools), about: estimateRequest({ tools: body.tools }).middle, output: 0 };
    messages.forEach((message, i) => {
      print = fingerprint(`${print}\n${JSON.stringify(message)}`);
      const seen = this.memory.get(print);
      if (seen) known = { after: i + 1, input: seen.input, about: seen.input, output: seen.output };
    });
    let most = known.input;
    let { about } = known;
    const fresh = messages.slice(known.after);
    fresh.forEach((message, i) => {
      const labels = labelBytes(message);
      const bounds = [mostTokensInMessage(message)];
      const before = this.texts.get(textPrint(message));
      if (before) bounds.push(before + labels);
      const ownReply = i === 0 && message?.role === "assistant" && known.output;
      if (ownReply) bounds.push(Math.ceil(known.output * 1.1) + labels);
      most += Math.min(...bounds);
      about += ownReply ? known.output : estimateRequest({ messages: [message] }).middle;
    });
    return { most, about, print, fresh, counted: known.after ? known.input : 0 };
  }

  /** Keep the provider's counts: numbers and fingerprints, never the text itself. */
  remember(size, usage) {
    keep(this.memory, size.print, { input: usage.input, output: usage.output });
    // Everything new in this prompt together was this big, so each part was at most that.
    const grew = usage.input - size.counted;
    for (const message of size.fresh) {
      const print = textPrint(message);
      if (grew > 0 && grew < (this.texts.get(print) ?? Infinity)) keep(this.texts, print, grew);
    }
  }

  // --- sending -------------------------------------------------------------------------

  /**
   * Send the request with two small additions: a cap on the reply, so the provider itself
   * stops when the money set aside runs out, and a request to report token counts.
   * If a provider refuses one of them, send it again the way that provider wants it.
   * A refused request is not charged.
   */
  async send(address, input, init, body, hold) {
    const host = hostOf(address);
    const habit = this.habits.get(host) || { cap: /(^|\.)(openai|groq)\.com$/.test(host) ? "max_completion_tokens" : "max_tokens", count: true };
    this.habits.set(host, habit);
    let plainer = false;
    for (let attempt = 0; ; attempt++) {
      const changed = { ...body };
      if (Number.isFinite(hold.reply)) {
        const field = positive(body.max_completion_tokens) ? "max_completion_tokens" : positive(body.max_tokens) ? "max_tokens" : habit.cap;
        changed[field] = hold.reply;
      }
      if (body.stream && habit.count) changed.stream_options = { ...body.stream_options, include_usage: true };
      const response = await this.forward(input, init, JSON.stringify(changed));
      if (response.status !== 400 && response.status !== 422) return response;
      const text = await response.text();
      if (attempt < 2 && this.adjust(habit, text, body)) continue;
      // Not every provider says what it disliked, so ask once more without the count.
      if (!plainer && body.stream && habit.count && !body.stream_options) {
        plainer = true;
        habit.count = false;
        continue;
      }
      if (plainer) habit.count = true; // that was not it
      return new Response(text, { status: response.status, statusText: response.statusText, headers: response.headers });
    }
  }

  adjust(habit, refusal, body) {
    if (habit.count && /stream_options|include_usage/.test(refusal)) { habit.count = false; return true; }
    if (positive(body.max_tokens) || positive(body.max_completion_tokens)) return false;
    if (habit.cap === "max_tokens" && /max_completion_tokens|max_tokens/.test(refusal)) { habit.cap = "max_completion_tokens"; return true; }
    if (habit.cap === "max_completion_tokens" && /max_completion_tokens/.test(refusal)) { habit.cap = "max_tokens"; return true; }
    return false;
  }

  forward(input, init, body) {
    // The headers go along as the same object. They are not opened, copied or kept.
    if (typeof Request === "function" && input instanceof Request) return this.next(new Request(input, { ...init, body }), undefined);
    return this.next(input, { ...init, body });
  }

  // --- reading the reply ---------------------------------------------------------------

  async watch(response, body, hold, size) {
    const { ledger } = this;
    if (!response.ok) {
      ledger.settle(hold, null); // a refused request is not charged
      return response;
    }
    const type = response.headers.get("content-type") || "";
    if (!response.body || (/json/i.test(type) && !body.stream)) {
      const text = await response.text();
      const reply = parse(text);
      this.close(hold, size, body, readUsage(reply?.usage), JSON.stringify(reply?.choices ?? text), reply?.choices?.[0]?.finish_reason);
      return new Response(text, { status: response.status, statusText: response.statusText, headers: response.headers });
    }
    return new Response(this.meterStream(response.body, body, hold, size), { status: response.status, statusText: response.statusText, headers: response.headers });
  }

  meterStream(source, body, hold, size) {
    const reader = source.getReader();
    const tally = new Tally();
    let finished = false;
    const finish = (extra) => {
      if (finished) return null;
      finished = true;
      return this.close(hold, size, body, tally.usage, tally.output, tally.reason, extra);
    };
    return new ReadableStream({
      pull: async (controller) => {
        try {
          const { value, done } = await reader.read();
          if (done) {
            const cut = finish();
            if (cut) controller.error(cut);
            else controller.close();
            return;
          }
          tally.read(value);
          this.ledger.live(hold, tally.tokens);
          if (hold.byMoney && tally.tokens > hold.reply * SLACK && !tally.usage) {
            reader.cancel().catch(() => {});
            controller.error(finish({ forced: true }));
            return;
          }
          controller.enqueue(value);
        } catch (error) {
          finish({ broken: true });
          controller.error(error);
        }
      },
      cancel: (reason) => {
        finish({ broken: true });
        return reader.cancel(reason);
      },
    });
  }

  /**
   * A reply is complete: write down its cost. Returns an error when the reply was cut
   * because the money set aside for it ran out, unless it is an answer that the visitor
   * can still read as far as it got.
   */
  close(hold, size, body, usage, output, reason, { forced = false, broken = false } = {}) {
    if (usage) {
      this.remember(size, usage);
      this.learn(hold, usage);
    }
    const cut = forced || (hold.byMoney && reason === "length" && !broken);
    const stopped = this.ledger.settle(hold, usage || this.guess(body, output), { source: usage ? "provider" : "estimate", cut });
    const readable = hold.asker.front && !forced && !/"arguments"|\u0000call/.test(output);
    return readable ? null : stopped;
  }

  /** A provider may charge more than the public list. Its next calls are held at its own rate. */
  learn(hold, usage) {
    const listed = costOf(hold.list, usage);
    if (!usage.charged || !listed) return;
    const times = Math.min(100, (usage.charged - ROUNDING) / listed);
    if (times > (this.markups.get(hold.seller) || 1)) keep(this.markups, hold.seller, times);
  }

  /** When a provider reports no count, count here, on the high side. */
  guess(body, output) {
    return { input: estimateRequest(body).high, output: typeof output === "string" ? estimateTokens(output).high : 0, cached: 0, stored: 0, charged: null };
  }
}

/** Reads a streamed reply as it passes: its text for a running count, then the real count. */
class Tally {
  constructor() {
    this.decoder = new TextDecoder();
    this.rest = "";
    this.output = "";
    this.tokens = 0;
    this.usage = null;
    this.reason = null;
  }

  read(bytes) {
    this.rest += this.decoder.decode(bytes, { stream: true });
    let end;
    while ((end = this.rest.indexOf("\n")) >= 0) {
      const line = this.rest.slice(0, end).trim();
      this.rest = this.rest.slice(end + 1);
      if (line.startsWith("data:")) this.event(line.slice(5).trim());
    }
    if (this.rest.length > 2_000_000) this.rest = ""; // no line is this long
  }

  event(text) {
    if (!text || text === "[DONE]") return;
    const chunk = parse(text);
    if (!chunk) return;
    this.usage = readUsage(chunk.usage || chunk.x_groq?.usage) || this.usage;
    const choice = chunk.choices?.[0];
    if (choice?.finish_reason) this.reason = choice.finish_reason;
    const delta = choice?.delta;
    if (!delta) return;
    let added = "";
    for (const part of [delta.content, delta.reasoning, delta.reasoning_content, delta.refusal]) if (typeof part === "string") added += part;
    for (const call of Array.isArray(delta.tool_calls) ? delta.tool_calls : []) added += `\u0000call${call?.function?.name || ""}${call?.function?.arguments || ""}`;
    if (!added) return;
    this.output += added;
    this.tokens += estimateTokens(added.replaceAll("\u0000call", "")).middle;
  }
}

function keep(map, key, value) {
  map.delete(key);
  map.set(key, value);
  if (map.size > 400) map.delete(map.keys().next().value);
}

const textPrint = (message) => fingerprint(`${message?.role}\n${typeof message?.content === "string" ? message.content : JSON.stringify(message?.content ?? "")}\n${JSON.stringify((message?.tool_calls || []).map((call) => call?.function))}`);

/** Room for what surrounds a message: its role, and the ids that tie a tool's answer to its call. */
const labelBytes = (message) => PER_MESSAGE + byteLength(`${message?.tool_call_id || ""}${message?.name || ""}${(message?.tool_calls || []).map((call) => call?.id || "").join("")}`) + 8 * (message?.tool_calls?.length || 0);

const FREE = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, perCall: 0, maxOutput: null, thinks: false };
const positive = (value) => (Number.isSafeInteger(value) && value > 0 ? value : null);

function parse(text) {
  if (typeof text !== "string") return null;
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" ? value : null;
  } catch { return null; }
}

function addressOf(input) {
  const raw = typeof input === "string" ? input : input?.href || input?.url || String(input);
  try { return new URL(raw, globalThis.location?.href).href; } catch { return String(raw); }
}
const pathOf = (address) => { try { return new URL(address).pathname; } catch { return ""; } };
const hostOf = (address) => { try { return new URL(address).hostname; } catch { return ""; } };

/** A body that is not plain text, read once. */
async function textOf(input, init) {
  const { body } = init;
  if (typeof body === "string") return body;
  if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) return new TextDecoder().decode(body);
  if (typeof Blob === "function" && body instanceof Blob) return body.text();
  if (body == null && typeof Request === "function" && input instanceof Request) return input.clone().text();
  return null;
}
return { Gate };
})();

// ----- meter/src/meter.js -----
const meter = (() => {
// Puts the parts together. A page normally has one meter. A simulation makes a second one
// for itself, with its own limit, its own prices and stand-ins for the sites it plays.

const { CENT, formatLimit, formatMoney, picoFromCents } = money;
const { Ledger } = ledger;
const { Gate } = gate;
const { Roster } = who;

const toCents = (pico) => Math.round((pico / CENT) * 1e6) / 1e6;

/**
 * limit      cents a question may cost, or null for no limit
 * book       where prices come from (see pricebook.js)
 * standIns   { "https://model.example/": answer } handles these addresses on the page.
 *            A meter with stand-ins only looks at those addresses.
 */
function createMeter({ page = globalThis, limit = 5, book, standIns = null, rules } = {}) {
  const ledger = new Ledger({ limit: limit === null ? Infinity : picoFromCents(limit) ?? 5 * CENT, rules });
  const roster = new Roster();
  const gate = new Gate({ ledger, roster, priceOf: (model, address) => book.priceOf(model, address), only: standIns ? Object.keys(standIns) : null });
  for (const [prefix, answer] of Object.entries(standIns || {})) gate.standIn(prefix, answer);
  const remove = gate.install(page);
  return { ledger, roster, gate, book, remove, ...publicFace({ ledger, roster, gate, book }) };
}

/** The part of a meter that pages may use. Money is in cents, and nothing here holds a key. */
function publicFace({ ledger, roster, gate, book }) {
  const receiptOf = (question) => {
    const receipt = ledger.receipt(question);
    if (!receipt) return null;
    const { limit, spent, lines, ...rest } = receipt;
    return { ...rest, limit_cents: limit === null ? null : toCents(limit), spent_cents: toCents(spent), lines: lines.map(({ money, ...line }) => ({ ...line, cents: toCents(money) })) };
  };
  return {
    /** The limit in cents a question, or null when there is none. */
    getLimit: () => (ledger.limit === Infinity ? null : toCents(ledger.limit)),
    setLimit(cents) {
      const pico = cents === null ? Infinity : picoFromCents(cents);
      if (pico === null) throw new TypeError("A limit is a number of cents, zero or more, or null for no limit.");
      ledger.setLimit(pico);
    },
    /** The current question's receipt: names, token counts and cents. Never what was said. */
    receipt: () => receiptOf(ledger.current),
    receipts: () => ledger.questions.map(receiptOf),
    receiptText: () => receiptText(ledger.receipt(), book),
    /** Hear about every change. Returns a function that stops it. */
    on: (listener) => ledger.on((event) => listener({ kind: event.kind, spent_cents: toCents(ledger.running()), limit_cents: ledger.limit === Infinity ? null : toCents(ledger.limit) })),
    /** Follow another runtime's trace on this page. */
    watch: (trace) => roster.watch(trace),
    setPrice: (model, price) => book.setPrice(model, price),
    /**
     * Answer an address on this page instead of on the network, for a simulation. What it
     * "costs" is counted the same way and marked as simulated on the bill.
     */
    standIn: (prefix, answer) => gate.standIn(prefix, answer),
  };
}

const niceName = (name) => {
  const words = String(name || "").replace(/^website_/, "").replace(/[_-]+/g, " ").trim();
  return words ? words[0].toUpperCase() + words.slice(1) : "Assistant";
};

/** A receipt people can paste into a message. */
function receiptText(receipt, book) {
  if (!receipt) return "No question has been asked yet.";
  const rows = receipt.lines.map((line) => {
    const who = line.partner ? `${niceName(line.agent)} (${line.site})` : niceName(line.agent);
    const notes = [`${line.calls} ${line.calls === 1 ? "call" : "calls"}`, `${line.input.toLocaleString("en-US")} in, ${line.output.toLocaleString("en-US")} out`];
    if (line.estimated) notes.push("partly estimated");
    if (line.stopped) notes.push("stopped at the limit");
    return `${who}: ${formatMoney(line.money)} (${notes.join(", ")})`;
  });
  const prices = [...(book?.found.entries() || [])].map(([model, { how, date }]) => (how === "own" ? `${model}: runs on your computer` : how === "typed" ? `${model}: the price you typed in` : `${model}: OpenRouter's public list, ${date}`));
  return [
    receipt.simulated ? "On Your Tab receipt: SIMULATION. No AI model was called and no money was spent." : "On Your Tab receipt",
    receipt.started.replace("T", " ").slice(0, 16) + " UTC",
    "",
    ...rows,
    "",
    `Total: ${formatMoney(receipt.spent)}${receipt.limit === null ? "" : ` of your ${formatLimit(receipt.limit)} limit`}`,
    receipt.estimated ? "Some token counts are estimates, because the AI provider did not report them." : `Token counts as reported by the ${receipt.simulated ? "simulated" : "AI"} provider.`,
    ...(prices.length ? [`Prices: ${prices.join("; ")}`] : []),
  ].join("\n");
}
return { createMeter, publicFace, niceName, receiptText };
})();

// ----- meter/src/pricebook.js -----
const pricebook = (() => {
// Where the meter gets its prices.
//
// 1. A price the visitor typed in for a model.
// 2. OpenRouter's public list, read once when the first question is asked. The request
//    is for the whole list, so it does not tell anyone which model is used. It carries no
//    key, no cookies and no page address.
// 3. A small copy of common prices that ships with the meter, for when the list cannot
//    be reached. The panel then says how old the price is.

const { LIST_URL, findPrice, isOwnComputer, readPriceList } = prices;

const PATIENCE = 2500; // milliseconds to wait for the live list when the copy already has a price
const LONGEST = 15_000; // and when it does not

class PriceBook {
  constructor({ copy = { date: "", models: {} }, fetchList = null, store = null, urls = [LIST_URL] } = {}) {
    this.copy = copy;
    this.fetchList = fetchList; // the page's own fetch, or null to stay offline
    this.store = store;
    this.urls = urls; // tried in this order: the public list, or a site's own dated copy of it
    this.live = null;
    this.found = new Map(); // model -> how its price was found, for the panel
    this.own = readOwn(store);
  }

  /** The visitor's price for a model, in dollars per million tokens. */
  setPrice(model, { input, output }) {
    for (const value of [input, output]) if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 10_000) throw new TypeError("A price is dollars per million tokens, zero or more.");
    this.own[model] = { input, output };
    this.found.delete(model);
    try { this.store?.setItem("on-your-tab-prices", JSON.stringify(this.own)); } catch { /* private windows may refuse */ }
  }

  /** Read a full list, once. Resolves to the table, or null when none can be read. */
  load() {
    this.loading ??= (async () => {
      for (const url of this.fetchList ? this.urls : []) {
        try {
          const response = await this.fetchList(url, { credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(LONGEST) });
          if (!response.ok) throw new Error(`error ${response.status}`);
          const json = await response.json();
          const saved = Boolean(json?.models && !json.data);
          const table = saved ? json.models : readPriceList(json);
          if (!Object.keys(table).length) throw new Error("the list is empty");
          this.live = { table, date: json.date || new Date().toISOString().slice(0, 10), live: !saved };
          return table;
        } catch (error) { console.info(`On Your Tab could not read ${url}: ${error?.message || error}`); }
      }
      return null;
    })();
    return this.loading;
  }

  async priceOf(model, address = "") {
    const name = String(model || "");
    if (Object.hasOwn(this.own, name)) {
      const { input, output } = this.own[name];
      const price = { input: Math.ceil(input * 1e6), output: Math.ceil(output * 1e6), perCall: 0, maxOutput: null, thinks: false };
      price.cacheRead = price.cacheWrite = price.input;
      return this.note(name, { id: name, how: "typed", price });
    }
    if (isOwnComputer(address)) return this.note(name, findPrice({}, name || "model", address));
    const spare = findPrice(this.copy.models, name, address);
    if (!this.live) await Promise.race([this.load(), new Promise((resolve) => setTimeout(resolve, spare ? PATIENCE : LONGEST))]);
    const live = this.live && findPrice(this.live.table, name, address);
    if (live) return this.note(name, live, this.live);
    return spare ? this.note(name, spare, this.copy) : null;
  }

  note(model, found, { date = "", live = false } = {}) {
    this.found.set(model, { id: found.id, how: found.how, date, live, input: found.price.input, output: found.price.output });
    return found.price;
  }
}

function readOwn(store) {
  try {
    const saved = JSON.parse(store?.getItem("on-your-tab-prices") || "{}");
    const own = {};
    for (const [model, price] of Object.entries(saved)) {
      if ([price?.input, price?.output].every((value) => typeof value === "number" && Number.isFinite(value) && value >= 0)) own[model] = { input: price.input, output: price.output };
    }
    return own;
  } catch { return {}; }
}
return { PriceBook };
})();

// ----- meter/src/panel.js -----
const panel = (() => {
// What the visitor sees: a small pill in the corner that opens into the whole bill.
//
// It lives in its own shadow tree, so the site's styles and the meter's cannot disturb
// each other. It is built from plain elements, never from strings of HTML, because the
// names of other sites' agents appear in it.

const { CENT, formatLimit, formatMoney, picoFromCents } = money;
const { niceName, receiptText } = meter;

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
function paint(lines) {
  let own = 0;
  const sites = [];
  const colours = new Map();
  for (const line of lines) {
    if (line.partner && !sites.includes(line.site)) sites.push(line.site);
    colours.set(line.key, line.partner ? PARTNER[sites.indexOf(line.site)] || REST : line.front ? OWN[0] : OWN[++own] || REST);
  }
  return colours;
}

function mountPanel({ ledger, book, corner = "left", look = "auto", host = document.body }) {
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
return { paint, mountPanel };
})();

// ----- meter/src/snapshot.js -----
const snapshot = (() => {
// Made by tools/build.mjs from site/prices/models.json, which comes from models.dev
// (MIT licence). Picodollars per token.
const SNAPSHOT = {
 "date": "2026-12-27",
 "models": {
  "qwen/qwen3.8-flash": {
   "input": 150000,
   "output": 470000,
   "cacheRead": 16000,
   "cacheWrite": 200000,
   "perCall": 0,
   "maxOutput": 131072,
   "thinks": true
  },
  "anthropic/claude-haiku-5.5": {
   "input": 100000,
   "output": 500000,
   "cacheRead": 10000,
   "cacheWrite": 125000,
   "perCall": 0,
   "maxOutput": 128000,
   "thinks": true,
   "tiers": [
    {
     "above": 100000,
     "input": 500000,
     "output": 2500000,
     "cacheRead": 50000,
     "cacheWrite": 625000
    }
   ]
  },
  "anthropic/claude-sonnet-4.6": {
   "input": 3000000,
   "output": 15000000,
   "cacheRead": 300000,
   "cacheWrite": 3750000,
   "perCall": 0,
   "maxOutput": 128000,
   "thinks": true
  },
  "anthropic/claude-sonnet-5.6": {
   "input": 2000000,
   "output": 10000000,
   "cacheRead": 100000,
   "cacheWrite": 2500000,
   "perCall": 0,
   "maxOutput": 128000,
   "thinks": true
  },
  "anthropic/claude-opus-5.6": {
   "input": 4000000,
   "output": 20000000,
   "cacheRead": 200000,
   "cacheWrite": 5000000,
   "perCall": 0,
   "maxOutput": 128000,
   "thinks": true
  },
  "anthropic/claude-fable-5.2": {
   "input": 8000000,
   "output": 40000000,
   "cacheRead": 200000,
   "cacheWrite": 10000000,
   "perCall": 0,
   "maxOutput": 128000,
   "thinks": true
  },
  "openai/gpt-5.5": {
   "input": 5000000,
   "output": 30000000,
   "cacheRead": 500000,
   "cacheWrite": 5000000,
   "perCall": 0,
   "maxOutput": 128000,
   "thinks": true,
   "tiers": [
    {
     "above": 272000,
     "input": 10000000,
     "output": 45000000,
     "cacheRead": 1000000,
     "cacheWrite": 10000000
    }
   ]
  },
  "openai/gpt-4o-mini": {
   "input": 150000,
   "output": 600000,
   "cacheRead": 75000,
   "cacheWrite": 150000,
   "perCall": 0,
   "maxOutput": 16384,
   "thinks": false
  },
  "openai/gpt-4.1-mini": {
   "input": 400000,
   "output": 1600000,
   "cacheRead": 100000,
   "cacheWrite": 400000,
   "perCall": 0,
   "maxOutput": 32768,
   "thinks": false
  },
  "openai/gpt-4.1-nano": {
   "input": 100000,
   "output": 400000,
   "cacheRead": 30000,
   "cacheWrite": 100000,
   "perCall": 0,
   "maxOutput": 32768,
   "thinks": false
  },
  "openai/gpt-oss-120b": {
   "input": 90000,
   "output": 360000,
   "cacheRead": 90000,
   "cacheWrite": 90000,
   "perCall": 0,
   "maxOutput": 131072,
   "thinks": true
  },
  "openai/gpt-oss-20b": {
   "input": 30000,
   "output": 130000,
   "cacheRead": 30000,
   "cacheWrite": 30000,
   "perCall": 0,
   "maxOutput": 131072,
   "thinks": true
  },
  "openai/gpt-6-luna": {
   "input": 100000,
   "output": 500000,
   "cacheRead": 10000,
   "cacheWrite": 125000,
   "perCall": 0,
   "maxOutput": 128000,
   "thinks": true,
   "tiers": [
    {
     "above": 272000,
     "input": 200000,
     "output": 750000,
     "cacheRead": 20000,
     "cacheWrite": 250000
    }
   ]
  },
  "google/gemini-3.8-flash": {
   "input": 750000,
   "output": 3750000,
   "cacheRead": 75000,
   "cacheWrite": 750000,
   "perCall": 0,
   "maxOutput": 65536,
   "thinks": true
  },
  "google/gemma-4-31b-it:free": {
   "input": 0,
   "output": 0,
   "cacheRead": 0,
   "cacheWrite": 0,
   "perCall": 0,
   "maxOutput": 32768,
   "thinks": true
  },
  "deepseek/deepseek-v4-flash": {
   "input": 90000,
   "output": 180000,
   "cacheRead": 18000,
   "cacheWrite": 90000,
   "perCall": 0,
   "maxOutput": 393216,
   "thinks": true
  },
  "deepseek/deepseek-chat": {
   "input": 257400,
   "output": 1028700,
   "cacheRead": 257400,
   "cacheWrite": 257400,
   "perCall": 0,
   "maxOutput": 16000,
   "thinks": false
  },
  "nvidia/nemotron-3.5-super-vl:free": {
   "input": 0,
   "output": 0,
   "cacheRead": 0,
   "cacheWrite": 0,
   "perCall": 0,
   "maxOutput": 131072,
   "thinks": true
  }
 }
};
return { SNAPSHOT };
})();

// ----- meter/src/main.js -----
const main = (() => {
// On Your Tab: a money meter for agentic websites.
//
//   <script src="./on-your-tab.js" data-limit="5"></script>
//
// Put it before the scripts that start your assistant. It counts what each question costs
// on the visitor's own AI key, agent by agent and site by site, and stops before the
// limit is passed. It never reads the key. Options, all of them optional:
//
//   data-limit="5"        cents a question may cost to begin with, or "none"
//   data-corner="right"   which bottom corner the pill sits in
//   data-look="dark"      "light", "dark" or "auto"
//   data-prices="…"       your own copy of the price list, for when the public one is down
//   data-panel="none"     no pill: draw your own with window.onYourTab

const { LIST_URL } = prices;
const { createMeter, publicFace } = meter;
const { PriceBook } = pricebook;
const { mountPanel, paint } = panel;
const { SNAPSHOT } = snapshot;

function start(page) {
  if (page.onYourTab) return; // two copies on one page would count everything twice
  const options = page.document?.currentScript?.dataset || {};
  const store = storage(page);
  const nativeFetch = page.fetch.bind(page);
  const urls = [LIST_URL, ...(options.prices ? [new URL(options.prices, page.document.baseURI).href] : [])];
  const book = new PriceBook({ copy: SNAPSHOT, fetchList: nativeFetch, store, urls });
  const saved = readLimit(store?.getItem("on-your-tab-limit"));
  const meter = createMeter({ page, limit: saved !== undefined ? saved : readLimit(options.limit) ?? (options.limit === "none" ? null : 5), book });

  page.onYourTab = Object.freeze({
    ...publicFace(meter),
    /** Make a second meter, for a simulation or a test. */
    create: (more) => createMeter({ page, book: new PriceBook({ copy: SNAPSHOT }), ...more }),
    PriceBook,
    paint,
  });
  meter.ledger.on(({ kind }) => {
    if (kind === "limit") try { store?.setItem("on-your-tab-limit", meter.getLimit() === null ? "none" : String(meter.getLimit())); } catch { /* private windows may refuse */ }
    page.dispatchEvent(new CustomEvent("onyourtab", { detail: { kind, spent_cents: meter.receipt()?.spent_cents ?? 0, limit_cents: meter.getLimit() } }));
  });

  if (options.panel === "none") return;
  const show = () => mountPanel({ ledger: meter.ledger, book, corner: options.corner, look: options.look });
  if (page.document.body) show();
  else page.document.addEventListener("DOMContentLoaded", show, { once: true });
}

/** undefined when nothing usable is there, null for "none", otherwise cents. */
function readLimit(text) {
  if (text === "none") return null;
  const cents = text ? Number(text) : NaN;
  return Number.isFinite(cents) && cents >= 0 ? cents : undefined;
}

function storage(page) {
  try { return page.localStorage; } catch { return null; }
}

if (typeof window !== "undefined" && typeof document !== "undefined") start(window);
return {  };
})();
})();

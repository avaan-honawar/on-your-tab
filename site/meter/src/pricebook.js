// Where the meter gets its prices.
//
// 1. A price the visitor typed in for a model.
// 2. OpenRouter's public list, read once when the first question is asked. The request
//    is for the whole list, so it does not tell anyone which model is used. It carries no
//    key, no cookies and no page address.
// 3. A small copy of common prices that ships with the meter, for when the list cannot
//    be reached. The panel then says how old the price is.

import { LIST_URL, findPrice, isOwnComputer, readPriceList } from "../../lib/prices.js";

const PATIENCE = 2500; // milliseconds to wait for the live list when the copy already has a price
const LONGEST = 15_000; // and when it does not

export class PriceBook {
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

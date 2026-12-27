// The desk: every price this site gives comes from here.
//
// The page, the site's own agents and other sites' agents all call the same functions, so
// they cannot give different answers. Nothing here touches the page or knows a key.

import { formatEstimate, formatLimit, formatMoney } from "./money.js";
import { findPrice } from "./prices.js";
import { describeSite, priceQuestion, unpackShape } from "./pricecheck.js";
import { ReadError, readSite } from "./reader.js";

export const COMMON_MODEL = "qwen/qwen3.8-flash";

// A few well-known models from cheap to dear, for "what would another model cost?"
export const MODELS_TO_COMPARE = ["qwen/qwen3.8-flash", "openai/gpt-4o-mini", "deepseek/deepseek-v4-flash", "google/gemini-3.8-flash", "anthropic/claude-haiku-5.5", "openai/gpt-5.5", "anthropic/claude-sonnet-5.6", "anthropic/claude-opus-5.6"];

const refuse = (reason, field) => ({ ok: false, reason, ...(field ? { field } : {}) });
const plain = (text) => String(text ?? "").toLowerCase().replace(/\s+/g, " ").trim();

/** True for an address inside a home or office network, or on this computer. */
export function isPrivateAddress(address) {
  let host;
  try { host = new URL(address).hostname.replace(/^\[|\]$/g, ""); } catch { return true; }
  if (host === "localhost" || /\.(localhost|local|internal|lan|home|test)$/.test(host) || !/[.:]/.test(host)) return true;
  if (host.includes(":")) return true; // a bare IPv6 address: no public site is known by one
  const parts = host.split(".").map(Number);
  if (parts.length !== 4 || parts.some(Number.isNaN)) return false;
  const [a, b] = parts;
  return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19));
}

export class Desk {
  /**
   * base        the folder this site is served from
   * book        where model prices come from (see meter/src/pricebook.js)
   * allowLocal  false when another site is asking: it must not use the visitor's browser
   *             to look around their home or office network
   */
  constructor({ base, book, fetch: fetcher = (...args) => globalThis.fetch(...args), allowLocal = true }) {
    this.base = base;
    this.book = book;
    this.allowLocal = allowLocal;
    this.fetch = (url, init) => {
      if (!allowLocal && isPrivateAddress(url)) return Promise.reject(new ReadError("address", "Only public web addresses can be checked."));
      return fetcher(url, init);
    };
    this.ownFetch = fetcher;
  }

  // --- the saved price list -----------------------------------------------------------

  /** The saved list of sites: { date, sites: [{ name, page, agent, shape, ... }] }. */
  list() {
    this.saved ??= this.ownFetch(new URL("prices/index.json", this.base).href)
      .then((response) => { if (!response.ok) throw new Error(String(response.status)); return response.json(); })
      .catch((error) => { this.saved = null; throw new ReadError("missing", `The price list could not be read (${error.message}).`); });
    return this.saved;
  }

  /** Find one listed site by its name. Null when none, or more than one, fits. */
  async listed(name) {
    const wanted = plain(name);
    if (!wanted) return null;
    const { sites } = await this.list();
    const exact = sites.filter((site) => plain(site.name) === wanted);
    if (exact.length) return exact[0];
    const close = sites.filter((site) => plain(site.name).includes(wanted));
    return close.length === 1 ? close[0] : null;
  }

  // --- the work -----------------------------------------------------------------------

  /** The price of a model, or a refusal in words. */
  async modelPrice(model = "") {
    const name = String(model || COMMON_MODEL).trim();
    const price = await this.book.priceOf(name, "");
    if (price) return { name, price, ...this.book.found.get(name) };
    const table = this.book.live?.table || this.book.copy.models;
    const last = plain(name).split("/").pop().split(/[-:]/)[0];
    const near = Object.keys(table).filter((id) => last.length > 2 && id.includes(last)).slice(0, 5);
    return refuse(`No public price was found for the model “${name.slice(0, 80)}”.${near.length ? ` Did you mean ${near.join(", ")}?` : ""}`, "model");
  }

  /**
   * Read a site's published files and price one question to it. Takes an address, or the
   * name of a site on the list. Returns the numbers; see checkPrice for words.
   */
  async price(place, model = "") {
    const priced = await this.modelPrice(model);
    if (priced.ok === false) return priced;
    let address = String(place ?? "").trim();
    if (address && !/[./:]/.test(address.replace(/\.$/, ""))) {
      const known = await this.listed(address).catch(() => null);
      if (!known?.agent) return refuse(`No site called “${address.slice(0, 80)}” is on the list. Give its web address.`, "address");
      address = known.agent;
    }
    try {
      const site = await readSite(address, { fetch: this.fetch });
      const shape = describeSite(site);
      return { ok: true, site: site.brand, address: site.base, shape, model: priced, result: priceQuestion(shape, priced.price) };
    } catch (error) {
      if (error instanceof ReadError) return refuse(error.message, "address");
      throw error;
    }
  }

  async checkPrice({ address, model }) {
    const found = await this.price(address, model);
    if (!found.ok) return found;
    const { site, shape, result } = found;
    return {
      ok: true, site, address: found.address, model: found.model.name,
      least: formatEstimate(result.least.middle), typical: formatEstimate(result.typical.middle),
      typical_range: `${formatEstimate(result.typical.low)} to ${formatEstimate(result.typical.high)}`,
      most: formatEstimate(result.most.middle),
      why_typical: workingTypical(result), why_most: workingMost(result),
      agents: 1 + shape.helpers.length, partner_sites: shape.partners.length,
      model_price_from: priceSource(found.model),
      note: "An estimate from the site's published files, not a measurement. Partner sites it calls would add their own cost.",
    };
  }

  async compareSites({ addresses, model }) {
    const answers = await Promise.all(addresses.map(async (address) => [address, await this.price(address, model)]));
    const good = answers.filter(([, found]) => found.ok).map(([, found]) => found).sort((a, b) => a.result.typical.middle - b.result.typical.middle);
    if (!good.length) return refuse(answers[0][1].reason, answers[0][1].field);
    return {
      ok: true, model: good[0].model.name, cheapest_first: good.map(({ site, address, result }) => ({ site, address, least: formatEstimate(result.least.middle), typical: formatEstimate(result.typical.middle), most: formatEstimate(result.most.middle) })),
      not_read: answers.filter(([, found]) => !found.ok).map(([address, found]) => ({ address: String(address).slice(0, 120), reason: found.reason })),
      note: "Estimates, each good to about plus or minus 40%. A smaller difference than that does not mean much.",
    };
  }

  async compareModels({ address, models }) {
    const first = await this.price(address, "");
    if (!first.ok) return first;
    const rows = [];
    const missing = [];
    for (const name of models?.length ? models : MODELS_TO_COMPARE) {
      const model = await this.modelPrice(name);
      if (model.ok === false) { missing.push(name); continue; }
      const result = priceQuestion(first.shape, model.price);
      rows.push({ model: model.id, sum: result.typical.middle, typical: formatEstimate(result.typical.middle), most: formatEstimate(result.most.middle) });
    }
    if (!rows.length) return refuse("No public price was found for those models.", "models");
    rows.sort((a, b) => a.sum - b.sum);
    return { ok: true, site: first.site, cheapest_first: rows.map(({ sum, ...row }) => row), ...(missing.length ? { no_price_for: missing } : {}), note: "Estimates. A dearer model may need fewer steps, which this does not count." };
  }

  /** The saved list, priced on any model. */
  async pricedList(model = "") {
    const priced = await this.modelPrice(model);
    if (priced.ok === false) return priced;
    const { date, listed, sites } = await this.list();
    return { ok: true, date, listed, model: priced, sites: sites.map((site) => ({ ...site, result: priceQuestion(unpackShape(site.shape, site.partners), priced.price) })) };
  }

  async searchPriceList({ text = "", order = "cheapest", count = 5, model }) {
    const list = await this.pricedList(model);
    if (!list.ok) return list;
    const words = plain(text).split(" ").filter(Boolean);
    const found = list.sites.filter((site) => words.every((word) => plain(`${site.name} ${site.page}`).includes(word)));
    const by = { cheapest: (a, b) => a.result.typical.middle - b.result.typical.middle, dearest: (a, b) => b.result.typical.middle - a.result.typical.middle, name: (a, b) => a.name.localeCompare(b.name) };
    return {
      ok: true, read_on: list.date, model: list.model.name, matches: found.length, sites_on_the_list: list.listed,
      sites: found.sort(by[order]).slice(0, count).map((site) => ({ site: site.name, page: site.page, typical: formatEstimate(site.result.typical.middle), most: formatEstimate(site.result.most.middle) })),
      note: "Searches names and addresses only, not what a site does. Prices are estimates from the files each site published on that day.",
    };
  }
}

const times = (count, word) => `${count.toLocaleString("en-US")} ${word}${count === 1 ? "" : "s"}`;

/** The sums behind a typical price, in words. */
export function workingTypical({ typical }) {
  const parts = typical.steps.map(({ agent, calls, why }) => `${agent}: ${times(calls, "call")} to the model (${why})`);
  return `${parts.join(". ")}. Together about ${typical.input.toLocaleString("en-US")} tokens read and ${typical.output.toLocaleString("en-US")} written.`;
}

/** The sums behind the most a question could cost, in words. */
export function workingMost({ most }) {
  if (most.calls === 1) return "The site has no tools, so it can only answer once.";
  const rule = most.bound === "clock"
    ? `The official runtime stops a question after 90 seconds. At two seconds a call${most.agentRuns > 1 ? ", four at a time," : ""} that is ${times(most.calls, "call")}.`
    : `The official runtime's own limits allow ${times(most.calls, "call")} to the model for one question.`;
  return `${rule} Each would read about ${most.average.toLocaleString("en-US")} tokens. Nearly every question costs far less.`;
}

export function priceSource({ how, date, live }) {
  if (how === "typed") return "the price you typed in";
  return `${live ? "OpenRouter's public list" : "a saved copy of public prices"}, ${date}${how === "matched" ? ". Your provider may charge something else" : ""}`;
}

/** A receipt as agents see it: short, in words, without anything that was said. */
export function receiptForAgents(receipt) {
  if (!receipt) return null;
  const money = (cents) => formatMoney(cents * 1e10);
  return {
    total: money(receipt.spent_cents), limit: receipt.limit_cents === null ? "none" : formatLimit(receipt.limit_cents * 1e10), calls: receipt.calls,
    who: receipt.lines.map((line) => ({ agent: line.agent, site: line.partner ? `${line.site} (another site)` : "this site", cost: money(line.cents), calls: line.calls, tokens_read: line.input, tokens_written: line.output, ...(line.stopped ? { stopped: "at the limit" } : {}) })),
    ...(receipt.stopped ? { stopped: `${receipt.stopped.who} was stopped at the limit` } : {}),
    ...(receipt.simulated ? { simulated: "A simulation: no AI model was called and no money was spent." } : {}),
    counted_by: receipt.estimated ? "partly estimated: the AI provider did not report every count" : "the AI provider's own token counts",
  };
}

export { findPrice };

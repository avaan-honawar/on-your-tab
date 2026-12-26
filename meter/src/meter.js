// Puts the parts together. A page normally has one meter. A simulation makes a second one
// for itself, with its own limit, its own prices and stand-ins for the sites it plays.

import { CENT, formatLimit, formatMoney, picoFromCents } from "../../lib/money.js";
import { Ledger } from "./ledger.js";
import { Gate } from "./gate.js";
import { Roster } from "./who.js";

const toCents = (pico) => Math.round((pico / CENT) * 1e6) / 1e6;

/**
 * limit      cents a question may cost, or null for no limit
 * book       where prices come from (see pricebook.js)
 * standIns   { "https://model.example/": answer } handles these addresses on the page.
 *            A meter with stand-ins only looks at those addresses.
 */
export function createMeter({ page = globalThis, limit = 5, book, standIns = null, rules } = {}) {
  const ledger = new Ledger({ limit: limit === null ? Infinity : picoFromCents(limit) ?? 5 * CENT, rules });
  const roster = new Roster();
  const gate = new Gate({ ledger, roster, priceOf: (model, address) => book.priceOf(model, address), only: standIns ? Object.keys(standIns) : null });
  for (const [prefix, answer] of Object.entries(standIns || {})) gate.standIn(prefix, answer);
  const remove = gate.install(page);
  return { ledger, roster, gate, book, remove, ...publicFace({ ledger, roster, gate, book }) };
}

/** The part of a meter that pages may use. Money is in cents, and nothing here holds a key. */
export function publicFace({ ledger, roster, gate, book }) {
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

export const niceName = (name) => {
  const words = String(name || "").replace(/^website_/, "").replace(/[_-]+/g, " ").trim();
  return words ? words[0].toUpperCase() + words.slice(1) : "Assistant";
};

/** A receipt people can paste into a message. */
export function receiptText(receipt, book) {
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

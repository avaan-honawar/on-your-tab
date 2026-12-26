// What this site's agents can do on the page.
//
// agent-manifest.json loads this file through "actions.module". Every action calls a
// function that the page's own buttons use too. One of them, set_limit, decides how much
// of the visitor's money may be spent. Money that is spent cannot be got back, so it is
// marked "irreversible" and the browser always asks the visitor first.

import { page } from "./app/page.js";
import { lookUps } from "./lib/actions.js";
import { receiptForAgents } from "./lib/desk.js";
import { formatLimit } from "./lib/money.js";

const NOTHING = { type: "object", additionalProperties: false, properties: {} };
const words = (cents) => (cents === null ? "no limit" : formatLimit(cents * 1e10));

/** The meter, when its script is on the page. */
const meter = () => globalThis.onYourTab;
const noMeter = { ok: false, reason: "The meter is not running on this page." };

export function registerActions(actions) {
  for (const action of lookUps(page.desk)) actions.register(action);

  actions.register({
    name: "show_price_check",
    description: "Put a site into the price check on this page and run it, so the visitor sees the sums and the picture. Changes only what the page shows.",
    effect: "write",
    inputSchema: { type: "object", additionalProperties: false, required: ["address"], properties: {
      address: { type: "string", minLength: 2, maxLength: 500, description: "The site's web address, or its name on the official list." },
      model: { type: "string", maxLength: 120, description: "An AI model. Leave it out unless the visitor named one." },
    } },
    execute: async (args) => (page.showPriceCheck ? page.showPriceCheck(args) : { ok: false, reason: "The price check is not on this page." }),
  });

  actions.register({
    name: "get_limit",
    description: "Read the visitor's limit: the most one question may cost on their AI key.",
    effect: "read",
    inputSchema: NOTHING,
    execute: async () => (meter() ? { ok: true, limit_per_question: words(meter().getLimit()) } : noMeter),
  });

  actions.register({
    name: "set_limit",
    description: "Change the visitor's limit for each question. Call it only with an amount the visitor gave. The browser asks them to confirm. It cannot turn the limit off.",
    effect: "irreversible",
    inputSchema: { type: "object", additionalProperties: false, required: ["cents"], properties: {
      cents: { type: "number", minimum: 0.01, maximum: 1000, description: "The new limit in US cents: 2 for two cents, 100 for a dollar." },
    } },
    execute: async ({ cents }) => {
      if (!meter()) return noMeter;
      const before = meter().getLimit();
      meter().setLimit(cents);
      return { ok: true, limit_per_question: words(meter().getLimit()), was: words(before) };
    },
  });

  actions.register({
    name: "get_receipt",
    description: "Read what the visitor's questions on this page have cost: the last question, and the one being answered now. Names, token counts and money, for each agent and site.",
    effect: "read",
    inputSchema: NOTHING,
    execute: async () => {
      if (!meter()) return noMeter;
      const receipts = meter().receipts();
      const last = receipts.at(-2);
      return { ok: true, last_question: receiptForAgents(last), this_question_so_far: receiptForAgents(receipts.at(-1)), ...(last ? {} : { note: "No earlier question has been asked since the page was opened." }) };
    },
  });
}

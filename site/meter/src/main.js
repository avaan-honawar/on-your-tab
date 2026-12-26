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

import { LIST_URL } from "../../lib/prices.js";
import { createMeter, publicFace } from "./meter.js";
import { PriceBook } from "./pricebook.js";
import { mountPanel, paint } from "./panel.js";
import { SNAPSHOT } from "./snapshot.js";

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

// What the page offers to the site's own agents. The page's script fills this in, and
// site-actions.js calls it, so a button and an agent always do the same thing.

import { Desk } from "../lib/desk.js";
import { LIST_URL } from "../lib/prices.js";
import { PriceBook } from "../meter/src/pricebook.js";
import { SNAPSHOT } from "../meter/src/snapshot.js";

export const BASE = new URL("../", import.meta.url).href;

const book = new PriceBook({ copy: SNAPSHOT, fetchList: (...args) => fetch(...args), urls: [LIST_URL, `${BASE}prices/models.json`] });

export const page = {
  desk: new Desk({ base: BASE, book }),
  /** Set by app/check.js: puts a site into the price check on the page and runs it. */
  showPriceCheck: null,
};

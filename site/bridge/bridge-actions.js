// What this site shares with other agentic sites: its price look-ups, and nothing else.
//
// Other sites' agents can ask what a question to a site costs before their visitor agrees
// to it. The runtime loads this file in a hidden frame on this site's origin. The frame
// has no page, no meter and no key, and these functions only read public files.

import { Desk } from "../lib/desk.js";
import { lookUps } from "../lib/actions.js";
import { PriceBook } from "../meter/src/pricebook.js";
import { SNAPSHOT } from "../meter/src/snapshot.js";
import { LIST_URL } from "../lib/prices.js";

const BASE = new URL("../", import.meta.url).href;
const EVERY_SITE = ["*"]; // the answers hold only public facts

export function registerActions(actions) {
  const fetchList = (...args) => fetch(...args);
  const book = new PriceBook({ copy: SNAPSHOT, fetchList, urls: [LIST_URL, `${BASE}prices/models.json`] });
  // Another site must not use the visitor's browser to look around their own network.
  const desk = new Desk({ base: BASE, book, allowLocal: false });
  for (const action of lookUps(desk)) actions.register({ ...action, availability: "bridge", callerOrigins: EVERY_SITE });
}

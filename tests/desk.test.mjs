// The price desk, the look-ups shared with other sites, and the generated files.

import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { Desk, isPrivateAddress } from "../site/lib/desk.js";
import { lookUps } from "../site/lib/actions.js";
import { CENT } from "../site/lib/money.js";
import { PriceBook } from "../site/meter/src/pricebook.js";
import { SNAPSHOT } from "../site/meter/src/snapshot.js";
import { ActionRegistry } from "../site/runtime/actions.js";
import { outputs } from "../tools/build.mjs";

const SITE = new URL("../site/", import.meta.url);
const HOME = "https://on-your-tab.example/";
const file = (path) => readFileSync(new URL(path, SITE), "utf8");
const network = JSON.stringify({ llm_config: { model_name: "m" }, tools: [{ name: "front", function: { description: "d" }, instructions: "Help the visitor. ".repeat(90) }] });
const manifest = (hocon) => JSON.stringify({ brand: "Tours", networks: [{ name: "tours", hocon }] });

function web(pages = {}) {
  const asked = [];
  const fetch = async (url) => {
    asked.push(String(url));
    if (pages[url] !== undefined) return new Response(pages[url]);
    const path = String(url).startsWith(HOME) ? String(url).slice(HOME.length) : null;
    return path && existsSync(new URL(path, SITE)) ? new Response(file(path)) : new Response("", { status: 404 });
  };
  return { asked, fetch };
}
const deskOn = (pages, more) => { const { asked, fetch } = web(pages); return { asked, desk: new Desk({ base: HOME, book: new PriceBook({ copy: SNAPSHOT }), fetch, ...more }) }; };
const TOURS = { "https://tours.example/agent-manifest.json": manifest("./tours.network.json"), "https://tours.example/tours.network.json": network };

test("a price comes with a range, its working and where the model price is from", async () => {
  const { desk } = deskOn(TOURS);
  const answer = await desk.checkPrice({ address: "tours.example" });
  assert.equal(answer.ok, true);
  assert.equal(answer.site, "Tours");
  assert.match(answer.typical, /^0\.\d+¢$/);
  assert.match(answer.typical_range, /^0\.\d+¢ to 0\.\d+¢$/);
  assert.match(answer.model_price_from, /OpenRouter's public list, \d{4}-\d\d-\d\d \(saved copy\)/);
  assert.match(answer.note, /not a measurement/);
});

test("an unknown model is refused, with near names", async () => {
  const { desk, asked } = deskOn(TOURS);
  const answer = await desk.checkPrice({ address: "tours.example", model: "qwen-super-9000" });
  assert.equal(answer.ok, false);
  assert.equal(answer.field, "model");
  assert.match(answer.reason, /Did you mean .*qwen/);
  assert.equal(asked.length, 0, "and no site was read for it");
});

test("a site on the list is found by its name, but not by a name that fits several", async () => {
  const { desk } = deskOn();
  const { sites } = await desk.list();
  assert.equal((await desk.listed("rayo")).name, "Rayo");
  assert.equal(await desk.listed("a"), null);
  assert.equal(await desk.listed(""), null);
  const answer = await desk.checkPrice({ address: "No such site here" });
  assert.match(answer.reason, /is on the list\. Give its web address/);
  assert.ok(sites.length > 300);
});

test("addresses inside a home network are known as such", () => {
  for (const address of ["http://localhost/", "http://127.0.0.1:8080/", "http://10.1.2.3/", "http://192.168.0.1/", "http://172.20.0.4/", "http://169.254.169.254/latest", "http://[::1]/", "http://printer.local/", "http://nas/", "http://100.100.1.1/", "nonsense"]) assert.equal(isPrivateAddress(address), true, address);
  for (const address of ["https://tours.example/", "https://8.8.8.8/", "https://172.40.0.1/", "https://sub.site.dev/x"]) assert.equal(isPrivateAddress(address), false, address);
});

test("another site cannot use the visitor's browser to look around their network", async () => {
  const sly = { "https://sly.example/agent-manifest.json": manifest("http://192.168.0.1/admin.network.json"), "http://192.168.0.1/admin.network.json": network };
  const { desk, asked } = deskOn(sly, { allowLocal: false });
  for (const address of ["http://192.168.0.1/", "http://localhost:3000/", "https://sly.example/"]) assert.equal((await desk.checkPrice({ address })).ok, false, address);
  assert.deepEqual(asked, ["https://sly.example/agent-manifest.json"], "not even through a public manifest that points there");
});

test("sites are compared cheapest first, and models too", async () => {
  const big = { ...TOURS, "https://big.example/agent-manifest.json": manifest("./tours.network.json"), "https://big.example/tours.network.json": network.replace(/Help the visitor\. /, "Help the visitor. ".repeat(400)) };
  const { desk } = deskOn(big);
  const sites = await desk.compareSites({ addresses: ["https://big.example/", "https://tours.example/", "https://gone.example/"] });
  assert.deepEqual(sites.cheapest_first.map(({ address }) => address), ["https://tours.example/", "https://big.example/"]);
  assert.equal(sites.not_read.length, 1);
  const models = await desk.compareModels({ address: "https://tours.example/" });
  assert.ok(models.cheapest_first.length >= 6);
  assert.match(models.cheapest_first[0].model, /qwen|gpt-4o-mini|deepseek/);
});

test("the saved list gives the same prices as the published table, and can be searched", async () => {
  const { desk } = deskOn();
  const list = await desk.pricedList();
  const table = JSON.parse(file("prices/sites.json"));
  const { models } = JSON.parse(file("prices/models.json"));
  assert.deepEqual(models["qwen/qwen3.8-flash"], SNAPSHOT.models["qwen/qwen3.8-flash"]);
  const published = new Map(table.sites.filter(({ ok }) => ok).map((site) => [site.agent, site.common.typical.cents[1]]));
  assert.equal(list.sites.length, table.read);
  for (const site of list.sites) assert.ok(Math.abs(site.result.typical.middle / CENT - published.get(site.agent)) < 1e-3, site.name);
  const cheap = await desk.searchPriceList({ order: "cheapest", count: 3 });
  const dear = await desk.searchPriceList({ order: "dearest", count: 3 });
  assert.equal(cheap.sites.length, 3);
  assert.ok(parseFloat(cheap.sites[0].typical) < parseFloat(dear.sites[0].typical));
  assert.equal((await desk.searchPriceList({ text: "zzzz no such site" })).matches, 0);
});

test("the look-ups pass the runtime's own checks, and the bridge shares only those", async () => {
  const { desk } = deskOn(TOURS);
  const registry = new ActionRegistry();
  for (const action of lookUps(desk)) registry.register({ base: HOME, network: "on_your_tab" }, action);
  const shared = [];
  const { registerActions } = await import("../site/bridge/bridge-actions.js");
  registerActions({ register: (definition) => shared.push(definition) });
  assert.deepEqual(shared.map(({ name }) => name), ["check_price", "compare_sites", "compare_models", "search_price_list"]);
  for (const { effect, availability, callerOrigins } of shared) assert.deepEqual([effect, availability, callerOrigins], ["read", "bridge", ["*"]]);
});

test("the generated files match their sources", async () => {
  for (const [path, text] of await outputs()) assert.ok(file(path) === text, `site/${path} is out of date: run node tools/build.mjs`);
});

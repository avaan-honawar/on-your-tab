// The site's own agents, run by the official runtime: the published network file, the
// real actions and the real meter. Only the AI model is a stand-in, and files come from
// this folder instead of the internet.

import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { register } from "node:module";

const SITE = new URL("../site/", import.meta.url);
const HOME = "https://on-your-tab.example/";
const OTHER = "https://tours.example/";
const RAYO = "https://akshit9162.github.io/rayo/";

// The runtime imports the actions from the site's address. Here that address is a folder.
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (name, context, next) => next(name.startsWith("${HOME}") ? new URL(name.slice(${HOME.length}), "${SITE.href}").href : name, context);`)}`);
globalThis.window ??= globalThis;
globalThis.location = new URL(HOME);

const network = (tools) => JSON.stringify({ llm_config: { model_name: "alibaba/qwen3.8-flash" }, tools });
const PAGES = {
  [`${OTHER}agent-manifest.json`]: JSON.stringify({ brand: "Tours", networks: [{ name: "tours", hocon: "./tours.network.json" }] }),
  [`${OTHER}tours.network.json`]: network([{ name: "front", function: { description: "Answers." }, instructions: "Help the visitor. ".repeat(60) }]),
  // A partner that is asked after consent. It has one agent and no tools here.
  [`${RAYO}agent-manifest.json`]: JSON.stringify({ brand: "Rayo", networks: [{ name: "rayo", front_man: "rayo_search", hocon: "./rayo.network.json" }], linking: { exports: [{ network: "rayo", front_man: "rayo_search", url: "rayo" }] } }),
  [`${RAYO}rayo.network.json`]: network([{ name: "rayo_search", function: { description: "Finds sites.", parameters: { type: "object", properties: { request: { type: "string" } }, required: ["request"] } }, instructions: "You find sites." }]),
};
const asked = [];
const real = globalThis.fetch;
globalThis.fetch = async (input) => {
  const { href } = new URL(String(input?.url || input), HOME);
  asked.push(href);
  if (PAGES[href] !== undefined) return new Response(PAGES[href]);
  const file = href.startsWith(HOME) ? new URL(href.slice(HOME.length).split("?")[0], SITE) : null;
  return file && existsSync(file) ? new Response(readFileSync(file)) : new Response("Not found", { status: 404 });
};
test.after(() => { globalThis.fetch = real; });

const { Engine } = await import("../site/runtime/engine.js");
const { LlmClient } = await import("../site/runtime/llm.js");
const { createMeter } = await import("../site/meter/src/meter.js");
const { PriceBook } = await import("../site/meter/src/pricebook.js");
const { SNAPSHOT } = await import("../site/meter/src/snapshot.js");
const { STAND_IN, centsIn, namesIn, standInProvider } = await import("../site/demo/stand-in.js");
const { page } = await import("../site/app/page.js");

const meter = createMeter({ page: globalThis, limit: 5, book: new PriceBook({ copy: SNAPSHOT }), standIns: { [`${STAND_IN}/`]: standInProvider() } });
globalThis.onYourTab = meter;

async function visit({ confirm = async () => true, consent = async () => "allow" } = {}) {
  const engine = new Engine({ originUrl: HOME });
  await engine.loadTop();
  engine.top.llm = new LlmClient({ baseUrl: STAND_IN, apiKey: "", trace: engine.trace, mock: true });
  engine.userRouter = { baseUrl: STAND_IN, mock: true, publisherFunded: false };
  const shown = { confirmed: [], consented: [] };
  engine.onActionConfirm = async (items) => { shown.confirmed.push(...items); return confirm(items); };
  engine.onConsent = async (info) => { shown.consented.push({ ...info, before: asked.length }); return consent(info); };
  meter.watch(engine.trace);
  return { engine, shown, ask: async (text) => (await engine.runTurn(text)).text };
}

test("a site's price is looked up, shown on the page and passed on", async () => {
  const shownOnPage = [];
  page.showPriceCheck = async (args) => { shownOnPage.push(args); return { ok: true, shown: "Tours" }; };
  const { ask, shown } = await visit();
  const answer = await ask(`What does one question to ${OTHER} cost?`);
  assert.match(answer, /One question to Tours costs about 0\.\d+¢/);
  assert.match(answer, /The most the rules allow/);
  assert.deepEqual(shownOnPage, [{ address: OTHER }]);
  assert.deepEqual([shown.confirmed.length, shown.consented.length], [0, 0], "looking up a price asks for nothing");
  assert.deepEqual(meter.receipt().lines.map(({ agent }) => agent), ["guide", "price_desk"]);
  assert.equal(meter.receipt().simulated, true);
});

test("two sites are compared, and one that cannot be read is named", async () => {
  const { ask } = await visit();
  const answer = await ask(`Which is cheaper to ask, ${OTHER} or https://nowhere.example/ ?`);
  assert.match(answer, /- Tours: about 0\.\d+¢/);
  assert.match(answer, /nowhere\.example.*No agent-manifest/);
});

test("the limit changes only after the visitor confirms", async () => {
  meter.setLimit(5);
  const no = await visit({ confirm: async () => false });
  assert.match(await no.ask("Set my limit to 2 cents a question."), /stays as it was/);
  assert.equal(meter.getLimit(), 5);
  assert.deepEqual(no.shown.confirmed.map(({ action, effect, arguments: args }) => [action, effect, args]), [["set_limit", "irreversible", { cents: 2 }]]);
  const yes = await visit();
  assert.match(await yes.ask("Set my limit to 2 cents a question."), /now 2¢ for each question. It was 5¢/);
  assert.equal(meter.getLimit(), 2);
  assert.match(await yes.ask("What is my limit?"), /limit is 2¢/);
  assert.equal(yes.shown.confirmed.length, 1, "reading it does not ask");
  meter.setLimit(5);
});

test("a receipt is about the question before, not the one being answered", async () => {
  const { ask } = await visit();
  await ask(`What does one question to ${OTHER} cost?`);
  const before = meter.receipt();
  const answer = await ask("What did my last question cost, and who spent it?");
  assert.match(answer, /Your last question cost/);
  assert.match(answer, /guide, this site/);
  assert.match(answer, /price desk, this site/);
  assert.match(answer, /simulation, so no money was spent/);
  assert.ok(answer.includes(`${before.spent_cents.toFixed(2)}¢`));
});

test("another site is contacted only after the visitor agrees, and never when they decline", async () => {
  const no = await visit({ consent: async () => "decline" });
  const start = asked.length;
  const answer = await no.ask("Find a site that can explain a bank letter, and tell me what asking it would cost.");
  assert.match(answer, /Rayo did not answer/);
  assert.equal(no.shown.consented.length, 1);
  assert.equal(no.shown.consented[0].peerLabel, "Rayo, a search engine for agentic sites");
  assert.ok(no.shown.consented[0].requestText.length <= 140);
  assert.ok(!asked.slice(start).some((url) => url.startsWith(RAYO)), "nothing was read from it");
  const yes = await visit();
  await yes.ask("Find a site that can explain a bank letter, and tell me what asking it would cost.");
  const [{ before }] = yes.shown.consented;
  assert.ok(asked.slice(before).some((url) => url.startsWith(RAYO)), "it was read after the yes");
  assert.ok(meter.receipt().lines.some(({ partner, site }) => partner && site === "akshit9162.github.io"), "and has its own line on the bill");
});

test("with a very low limit the partner is stopped, and the visitor still gets an answer", async () => {
  const before = meter.getLimit();
  const rayo = PAGES[`${RAYO}rayo.network.json`];
  PAGES[`${RAYO}rayo.network.json`] = rayo.replace("You find sites.", "You find sites. ".repeat(400)); // about its real size
  meter.setLimit(0.1);
  try {
    const answer = await (await visit()).ask("Find a site that can explain a bank letter, and tell me what asking it would cost.");
    assert.match(answer, /Rayo was stopped at your limit of 0\.1¢ a question/);
    const { spent_cents, stopped, lines } = meter.receipt();
    assert.ok(spent_cents > 0 && spent_cents <= 0.1, `${spent_cents} cents`);
    assert.equal(stopped.site, "akshit9162.github.io");
    assert.ok(lines.find(({ front }) => front).calls >= 2, "the guide had the last word");
  } finally {
    meter.setLimit(before);
    PAGES[`${RAYO}rayo.network.json`] = rayo;
  }
});

test("the guide says no to paying a bill, and to a request the stand-in does not follow", async () => {
  const { ask } = await visit();
  assert.match(await ask("Can you pay my AI bill for me?"), /^No\. I cannot pay/);
  assert.match(await ask("Sing me a song"), /This is a simulation/);
});

test("the agents have only the tools they need, and only one of those asks first", async () => {
  const { engine } = await visit();
  const spec = (name) => engine.top.network.getAgentSpec(name);
  assert.deepEqual(spec("limit_desk").tools, ["website_get_limit", "website_set_limit"]);
  const catalog = engine.actions.catalog({ base: engine.top.base, network: "on_your_tab" });
  assert.equal(catalog.length, 8);
  assert.deepEqual(catalog.filter(({ effect }) => effect === "irreversible").map(({ name, ref }) => name || ref.split("#")[1]), ["set_limit"]);
});

test("our own agents are cheap to ask: under 2,000 tokens a step for each", async () => {
  const { shape } = await page.desk.price(HOME);
  for (const agent of [shape.front, ...shape.helpers]) assert.ok(agent.perStep < 2000, `${agent.name}: ${agent.perStep}`);
});

test("the stand-in reads names and amounts out of plain sentences", () => {
  assert.deepEqual(namesIn("What does one question to Rayo cost?"), ["Rayo"]);
  assert.deepEqual(namesIn("Which is cheaper to ask, Agent Atlas or Pricing Beacon?"), ["Agent Atlas", "Pricing Beacon"]);
  assert.deepEqual(namesIn("Price one question to each of these: https://a.example/x , https://b.example/y"), ["https://a.example/x", "https://b.example/y"]);
  assert.deepEqual(["2 cents", "$1", "0.5¢", "1.50 dollars", "nothing"].map(centsIn), [2, 100, 0.5, 150, null]);
});

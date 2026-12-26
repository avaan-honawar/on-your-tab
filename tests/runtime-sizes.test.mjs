// Runs the official runtime, unchanged, with a stand-in for the model, and weighs what it
// really sends. This keeps the price check's assumptions honest: if a newer runtime sends
// something else, these tests fail.
import test from "node:test";
import assert from "node:assert/strict";
import { Engine } from "../site/runtime/engine.js";
import { estimateRequest, estimateTokens } from "../site/lib/tokens.js";
import { parseNetwork } from "../site/lib/reader.js";
import { describeSite, priceQuestion, ASSUME } from "../site/lib/pricecheck.js";

const BASE = "https://site.example/app";
const describe = (text) => ({ description: text, parameters: { type: "object", properties: { request: { type: "string", description: "The request in plain language." } }, required: ["request"] } });
const NETWORK = {
  llm_config: { model_name: "maker/model" }, max_steps: 6, cruse: { version: 1 },
  tools: [
    { name: "front", function: describe("Answers visitors."), instructions: "You are the assistant on a small shop's website. Answer from your tools, and say when you do not know. ".repeat(20), tools: ["orders", "website_read_shop", "https://partner.example/p/tours"] },
    { name: "orders", function: describe("Places and changes orders."), instructions: "You place and change orders for the shop's assistant. Read the basket first. ".repeat(12), tools: ["website_place_order"] },
    { name: "website_read_shop", function: describe("Read the shop."), toolbox: "website_read_shop" },
    { name: "website_place_order", function: describe("Place the order."), toolbox: "website_place_order" },
  ],
};
const MANIFEST = { networks: [{ name: "shop", hocon: "./shop.network.json" }], llm_router: { base_url: "https://router.example/v1", byok_router: "https://router.example/v1" }, allowed_peers: ["https://partner.example"], actions: { version: 1, agentTools: ["read_shop", "place_order"] } };

/** Ask one question. `script(body, nth)` decides what the stand-in model replies. */
async function ask(script) {
  const sent = [];
  const before = { fetch: globalThis.fetch, location: globalThis.location };
  globalThis.location = new URL(`${BASE}/`);
  globalThis.fetch = async (url, init) => {
    const address = new URL(url).href;
    if (address === `${BASE}/agent-manifest.json`) return Response.json(MANIFEST);
    if (address === `${BASE}/shop.network.json`) return Response.json(NETWORK);
    if (!address.endsWith("/chat/completions")) return new Response("", { status: 404 });
    const body = JSON.parse(init.body);
    sent.push(body);
    return new Response(`data: ${JSON.stringify({ model: body.model, choices: [{ delta: script(body, sent.length) }] })}\n\ndata: [DONE]\n\n`);
  };
  try {
    const engine = new Engine({ originUrl: BASE, byokKey: "a-made-up-key" });
    engine.actions.discoveryIssues = [];
    const original = console.warn;
    console.warn = () => {};
    await engine.loadTop().finally(() => { console.warn = original; });
    const register = (name, effect) => engine.actions.register({ base: BASE, network: "shop" }, {
      name, effect, description: "Read the shop's products, prices and opening hours, and the basket on this page. Call it before answering a question about any of them.",
      inputSchema: { type: "object", properties: { product: { type: "string", description: "A product's name, if the visitor gave one." } }, additionalProperties: false },
      execute: async () => ({ ok: true }),
    });
    register("read_shop", "read");
    register("place_order", "write");
    const result = await engine.runTurn("What do you sell?").catch((error) => error);
    return { sent, result };
  } finally {
    Object.assign(globalThis, { fetch: before.fetch });
    if (before.location === undefined) delete globalThis.location;
  }
}

const site = describeSite({ manifest: MANIFEST, network: parseNetwork(JSON.stringify(NETWORK), "shop") });

test("the weight of one step matches what the official runtime sends, within 12%", async () => {
  const { sent } = await ask(() => ({ content: "We sell tea." }));
  assert.equal(sent.length, 1, "a straight answer takes one call");
  const real = estimateRequest(sent[0]).middle - estimateTokens("What do you sell?").middle;
  assert.ok(Math.abs(site.front.perStep / real - 1) < 0.12, `worked out ${site.front.perStep}, sent ${real}`);
});

test("a specialist's weight matches too", async () => {
  const { sent } = await ask((body, nth) => (nth === 1 ? { tool_calls: [{ index: 0, id: "c", function: { name: "orders", arguments: '{"request":"Order tea"}' } }] } : { content: "Done." }));
  assert.equal(sent.length, 3);
  const real = estimateRequest(sent[1]).middle;
  assert.ok(Math.abs(site.helpers[0].perStep / real - 1) < 0.15, `worked out ${site.helpers[0].perStep}, sent ${real}`);
});

test("the constants measured from the runtime are still right", async () => {
  const { sent } = await ask(() => ({ content: "We sell tea." }));
  const note = estimateTokens(sent[0].messages[0].content).middle - estimateTokens(NETWORK.tools[0].instructions).middle;
  assert.ok(Math.abs(note - ASSUME.runtimeNote) < 40, `the runtime adds ${note} tokens to each agent`);
  const size = (name) => estimateTokens(JSON.stringify(sent[0].tools.find((tool) => tool.function.name === name))).middle;
  assert.ok(Math.abs(size("render_cruse") - ASSUME.widgetTool) < 30, `render_cruse is ${size("render_cruse")}`);
  assert.ok(Math.abs(size("p_tours") - ASSUME.partnerTool) < 20, `a partner is ${size("p_tours")}`);
});

test("the runtime's own limits are still the ones the worst case uses", async () => {
  let front = 0;
  const { sent, result } = await ask((body) => {
    const isFront = body.tools.some((tool) => tool.function.name === "orders");
    if (isFront) front += 1;
    return { tool_calls: isFront
      ? [1, 2, 3, 4, 5].map((n) => ({ index: n - 1, id: `c${front}-${n}`, function: { name: "orders", arguments: '{"request":"again"}' } }))
      : [{ index: 0, id: "x", function: { name: "website_place_order", arguments: "{}" } }] };
  });
  assert.match(String(result), /used all 6 of its steps/);
  assert.equal(front, 6, "the front agent stops at its step limit");
  assert.equal(sent.length, 6 + (ASSUME.agentRuns - 1) * 6, "24 agent runs, six steps each");
  const { most } = priceQuestion(site, { input: 1, output: 1, cacheRead: 1, cacheWrite: 1, perCall: 0, maxOutput: null, thinks: false });
  assert.equal(most.byRules, sent.length, "the price check counts the same number");
});

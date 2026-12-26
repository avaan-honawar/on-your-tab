import test from "node:test";
import assert from "node:assert/strict";
import { parseNetwork } from "../site/lib/reader.js";
import { describeSite, priceQuestion, ASSUME } from "../site/lib/pricecheck.js";

const PRICE = { input: 150_000, output: 470_000, cacheRead: 16_000, cacheWrite: 150_000, perCall: 0, maxOutput: 131_072, thinks: false };
const agent = (name, tools = [], more = {}) => ({ name, instructions: "Help the visitor with this site. ".repeat(40), function: { description: "Helps." }, tools, ...more });
const action = (name) => ({ name, toolbox: name, function: { description: "Reads." } });
const site = (tools, more = {}, manifest = null) => describeSite({ manifest, network: parseNetwork(JSON.stringify({ tools, ...more }), "x") });

test("least, typical and most are in that order, for every shape of site", () => {
  const shapes = {
    "answers from memory": site([agent("a")]),
    "one agent with an action": site([agent("a", ["website_read"]), action("website_read")]),
    "a specialist": site([agent("a", ["b"]), agent("b", ["website_read"]), action("website_read")]),
    "partners": site([agent("a", ["https://p.example/x"])]),
    "a tool server": site([agent("a", ["https://p.example/mcp"])]),
  };
  for (const [name, shape] of Object.entries(shapes)) {
    const { least, typical, most } = priceQuestion(shape, PRICE);
    assert.ok(least.middle > 0 && least.middle <= typical.middle && typical.middle <= most.middle, name);
    for (const answer of [least, typical, most]) {
      assert.ok(answer.low <= answer.middle && answer.middle <= answer.high, name);
      assert.ok(Number.isSafeInteger(answer.middle), name);
    }
  }
});

test("a site with no tools cannot run up a long bill", () => {
  const { most } = priceQuestion(site([agent("a")]), PRICE);
  assert.equal(most.calls, 1);
});

test("an agent alone stops at its own step limit", () => {
  const { most } = priceQuestion(site([agent("a", ["website_read"]), action("website_read")], { max_steps: 5 }), PRICE);
  assert.equal(most.calls, 5);
});

test("with helpers, 24 runs or 90 seconds stop it, whichever comes first", () => {
  const few = priceQuestion(site([agent("a", ["b"]), agent("b", ["website_read"]), action("website_read")], { max_steps: 4 }), PRICE).most;
  assert.equal(few.calls, 24 * 4);
  assert.equal(few.bound, "rules");
  const many = priceQuestion(site([agent("a", ["b"]), agent("b", ["website_read"]), action("website_read")], { max_steps: 50 }), PRICE).most;
  assert.equal(many.calls, (ASSUME.seconds / ASSUME.secondsPerStep) * ASSUME.atOnce);
  assert.equal(many.bound, "clock");
});

test("agents that call each other in a circle are counted once", () => {
  const loop = site([agent("a", ["b"]), agent("b", ["a", "b"])]);
  assert.deepEqual([loop.front.name, ...loop.helpers.map((helper) => helper.name)], ["a", "b"]);
});

test("an older network file gives every agent every action, as the runtime does", () => {
  const manifest = { networks: [], actions: { agentTools: ["one", "two", "three"] } };
  const old = site([agent("a", ["b"]), agent("b")], {}, manifest);
  assert.equal(old.front.tools.website, 3);
  assert.equal(old.helpers[0].tools.website, 3);
});

test("a free model costs nothing, a model that thinks costs more", () => {
  const shape = site([agent("a", ["website_read"]), action("website_read")]);
  const free = { ...PRICE, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  assert.equal(priceQuestion(shape, free).most.middle, 0);
  assert.ok(priceQuestion(shape, { ...PRICE, thinks: true }).typical.middle > priceQuestion(shape, PRICE).typical.middle);
});

test("longer instructions cost more", () => {
  const short = priceQuestion(site([agent("a")]), PRICE).typical.middle;
  const long = priceQuestion(site([agent("a", [], { instructions: "Help the visitor. ".repeat(4000) })]), PRICE).typical.middle;
  assert.ok(long > short * 5);
});

test("odd values in a file do not break the sum", () => {
  for (const more of [{ max_steps: -1 }, { max_steps: 1e9 }, { max_steps: "many" }, { cruse: "yes" }, { llm_config: { model_name: 42 } }]) {
    const { most } = priceQuestion(site([agent("a", ["website_read", null, 5, {}, "gone"], { command: 7 }), action("website_read")], more), PRICE);
    assert.ok(Number.isFinite(most.middle), JSON.stringify(more));
  }
});

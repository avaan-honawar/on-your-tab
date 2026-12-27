import test from "node:test";
import assert from "node:assert/strict";
import { readPriceList, findPrice, costOf, mostForInput, mostPerOutputToken, readUsage, isOwnComputer } from "../site/lib/prices.js";
import { fromModelsDev } from "../tools/prices.mjs";

const LIST = readPriceList({ data: [
  { id: "qwen/qwen3.8-flash", pricing: { prompt: "0.00000015", completion: "0.00000047", input_cache_read: "0.000000016" }, top_provider: { max_completion_tokens: 131072 }, reasoning: { default_enabled: true } },
  { id: "anthropic/claude-sonnet-4.6", pricing: { prompt: "0.000003", completion: "0.000015", input_cache_read: "0.0000003", input_cache_write: "0.00000375" }, top_provider: { max_completion_tokens: 128000 } },
  { id: "openai/gpt-5.5", pricing: { prompt: "0.000005", completion: "0.00003" } },
  { id: "openai/gpt-long", pricing: { prompt: "0.000001", completion: "0.000004", overrides: [{ min_prompt_tokens: 200000, prompt: "0.000002", completion: "0.000006" }] } },
  { id: "maker/by-the-hour", pricing: { prompt: "0.0000001", completion: "0.0000004", overrides: [{ utc_start: 1500, utc_end: 100, prompt: "0.0000001", completion: "0.0000004" }, { utc_start: 100, utc_end: 1500, prompt: "0.0000003", completion: "0.0000009" }] } },
  { id: "maker/free:free", pricing: { prompt: "0", completion: "0" } },
  { id: "maker/per-call", pricing: { prompt: "0.000001", completion: "0.000001", request: "0.01" } },
  { id: "router/auto", pricing: { prompt: "-1", completion: "-1" } },
  { id: "maker/broken", pricing: { prompt: "cheap", completion: "0.1" } },
  { id: 42, pricing: { prompt: "0", completion: "0" } },
  null,
] });

test("the public list becomes a table, and unusable prices are left out", () => {
  assert.deepEqual(Object.keys(LIST).sort(), ["anthropic/claude-sonnet-4.6", "maker/by-the-hour", "maker/free:free", "maker/per-call", "openai/gpt-5.5", "openai/gpt-long", "qwen/qwen3.8-flash"].sort());
  assert.equal(LIST["qwen/qwen3.8-flash"].input, 150_000);
  assert.equal(LIST["qwen/qwen3.8-flash"].thinks, true);
  assert.deepEqual(readPriceList(null), {});
  assert.deepEqual(readPriceList({ data: "no" }), {});
});

test("the saved copy is made from the open database in the same shape", () => {
  const table = fromModelsDev({ openrouter: { models: {
    "qwen/qwen3.8-flash": { reasoning: true, limit: { output: 131072 }, cost: { input: 0.15, output: 0.47, cache_read: 0.016 } },
    "openai/gpt-long": { limit: {}, cost: { input: 1, output: 4, tiers: [{ input: 2, output: 6, tier: { type: "context", size: 200000 } }] } },
    "maker/no-price": { limit: { output: 5 } },
    "maker/broken": { cost: { input: "cheap", output: 1 } },
  } } });
  assert.deepEqual(Object.keys(table), ["qwen/qwen3.8-flash", "openai/gpt-long"]);
  assert.deepEqual(table["qwen/qwen3.8-flash"], LIST["qwen/qwen3.8-flash"]);
  assert.deepEqual(table["openai/gpt-long"], LIST["openai/gpt-long"]);
  assert.deepEqual(fromModelsDev(null), {});
});

test("every default model of the official runtime can be matched", () => {
  assert.equal(findPrice(LIST, "alibaba/qwen3.8-flash", "https://api.otari.ai/api/v1").id, "qwen/qwen3.8-flash");
  assert.equal(findPrice(LIST, "claude-sonnet-4-6", "https://api.anthropic.com/v1").id, "anthropic/claude-sonnet-4.6");
  assert.equal(findPrice(LIST, "claude-sonnet-4-6-20260217", "https://api.anthropic.com/v1").id, "anthropic/claude-sonnet-4.6");
  assert.equal(findPrice(LIST, "gpt-5.5", "https://api.openai.com/v1").id, "openai/gpt-5.5");
  assert.equal(findPrice(LIST, "qwen/qwen3.8-flash", "https://openrouter.ai/api/v1").how, "listed");
  assert.equal(findPrice(LIST, "qwen/qwen3.8-flash", "https://api.otari.ai/api/v1").how, "matched");
});

test("an unknown model has no price, and none is guessed", () => {
  for (const name of ["", null, "my-alias", "maker/unknown", "router/auto", "__proto__", "constructor", "toString"]) {
    assert.equal(findPrice(LIST, name, "https://llm.example.com/v1"), null, String(name));
  }
});

test("a model on the visitor's own computer costs no money", () => {
  for (const address of ["http://localhost:11434/v1", "http://127.0.0.1:4000/v1", "http://[::1]:1/v1"]) {
    assert.equal(findPrice(LIST, "anything", address).how, "own", address);
  }
  assert.equal(isOwnComputer("https://localhost.example.com"), false);
  assert.equal(isOwnComputer("https://127.0.0.1.example.com"), false);
});

test("cost is tokens times price", () => {
  const price = LIST["qwen/qwen3.8-flash"];
  assert.equal(costOf(price, { input: 1000, output: 100 }), 1000 * 150_000 + 100 * 470_000);
  assert.equal(costOf(price, { input: 1000, output: 0, cached: 400 }), 600 * 150_000 + 400 * 16_000);
  assert.equal(costOf(price, { input: 1000, output: 0, cached: 5000 }), 1000 * 16_000, "more stored tokens than tokens sent cannot go negative");
  assert.equal(costOf(LIST["maker/per-call"], { input: 0, output: 0 }), 1e10);
});

test("long prompts and dear hours use the higher price", () => {
  const long = LIST["openai/gpt-long"];
  assert.equal(costOf(long, { input: 199_999, output: 1 }), 199_999 * 1e6 + 4e6);
  assert.equal(costOf(long, { input: 200_000, output: 1 }), 200_000 * 2e6 + 6e6);
  assert.equal(mostPerOutputToken(long, 200_000), 6e6);
  assert.equal(LIST["maker/by-the-hour"].input, 300_000);
  assert.equal(LIST["maker/by-the-hour"].output, 900_000);
});

test("money held for a prompt covers the dearest way it can be charged", () => {
  const price = LIST["anthropic/claude-sonnet-4.6"];
  assert.equal(mostForInput(price, 1000), 1000 * 3_750_000, "storing a prompt costs more than sending it");
  for (const usage of [{ input: 1000 }, { input: 1000, cached: 500 }, { input: 1000, stored: 1000 }, { input: 1000, cached: 200, stored: 300 }]) {
    assert.ok(costOf(price, { ...usage, output: 0 }) <= mostForInput(price, 1000));
  }
});

test("a provider's token count is read, and nonsense is not believed", () => {
  assert.deepEqual(readUsage({ prompt_tokens: 100, completion_tokens: 20 }), { input: 100, output: 20, cached: 0, stored: 0, charged: null, exact: false });
  assert.equal(readUsage({ prompt_tokens: 100, completion_tokens: 20, total_tokens: 170 }).output, 70, "thinking counted only in the total");
  assert.equal(readUsage({ prompt_tokens: 100, completion_tokens: 20, prompt_tokens_details: { cached_tokens: 900 } }).cached, 100);
  assert.equal(readUsage({ prompt_tokens: 100, completion_tokens: 20, cost: 0.0001 }).charged, 1e8);
  for (const bad of [null, undefined, "x", {}, { prompt_tokens: 0, completion_tokens: 0 }, { prompt_tokens: -5, completion_tokens: 1 }, { prompt_tokens: "100", completion_tokens: 1 }, { prompt_tokens: 1.5, completion_tokens: 1 }, { prompt_tokens: 10 }, { prompt_tokens: NaN, completion_tokens: 1 }, { prompt_tokens: 1e300, completion_tokens: 1 }]) {
    assert.equal(readUsage(bad), null, JSON.stringify(bad));
  }
});

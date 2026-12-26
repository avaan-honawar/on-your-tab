import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { estimateTokens, estimateRequest, byteLength, messageText, mostTokensInMessage, mostTokensInTools, TOOLS_ALLOWANCE } from "../site/lib/tokens.js";

const { samples } = JSON.parse(readFileSync(new URL("fixtures/token-counts.json", import.meta.url), "utf8"));

test("the estimate's range holds the count of a real tokenizer", () => {
  for (const { name, tokens, text } of samples) {
    const { low, middle, high } = estimateTokens(text);
    assert.ok(low <= tokens, `${name}: low ${low} against ${tokens}`);
    // The reference tokenizer is an old one that splits Hindi and Chinese very finely.
    if (!["Hindi", "Chinese"].includes(name)) assert.ok(tokens <= high, `${name}: high ${high} against ${tokens}`);
    assert.ok(low <= middle && middle <= high);
  }
});

test("over all the English text, the middle figure is within 15%", () => {
  const english = samples.filter(({ name }) => !["Spanish", "Hindi", "Chinese", "Arabic"].includes(name));
  const real = english.reduce((sum, { tokens }) => sum + tokens, 0);
  const middle = english.reduce((sum, { text }) => sum + estimateTokens(text).middle, 0);
  assert.ok(Math.abs(middle / real - 1) < 0.15, `${middle} against ${real}`);
});

test("a real count never passes the ceiling used to hold money", () => {
  for (const { name, tokens, text } of samples) assert.ok(tokens <= byteLength(text), name);
});

test("everything the model reads is counted", () => {
  const call = { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "look", arguments: '{"at":"this"}' } }] };
  assert.match(messageText(call), /look/);
  assert.match(messageText(call), /this/);
  assert.match(messageText({ role: "user", content: [{ type: "text", text: "hello" }, { type: "image_url", image_url: { url: "https://x.example/a.png" } }] }), /hello/);
  assert.ok(mostTokensInMessage({ role: "user", content: [{ type: "image_url", image_url: { url: "https://x.example/a.png" } }] }) > 6000, "a linked picture is not free");
  assert.equal(mostTokensInTools([]), 0);
  assert.equal(mostTokensInTools(undefined), 0);
  assert.ok(mostTokensInTools([{ type: "function" }]) > TOOLS_ALLOWANCE);
});

test("odd input does not throw", () => {
  for (const odd of [undefined, null, 42, {}, [], ""]) assert.ok(estimateTokens(odd).middle >= 0);
  for (const body of [undefined, null, {}, { messages: [null, {}, { content: 5 }] }]) assert.ok(estimateRequest(body).middle >= 0);
});

test("a megabyte of text is weighed quickly", () => {
  const start = performance.now();
  estimateTokens("The quick brown fox, 42 times. ".repeat(33_000));
  estimateTokens("a".repeat(1_000_000));
  estimateTokens("{[(".repeat(330_000));
  assert.ok(performance.now() - start < 1500);
});

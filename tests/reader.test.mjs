import test from "node:test";
import assert from "node:assert/strict";
import { placesToLook, readText, readSite, parseNetwork, ReadError, LIMITS } from "../site/lib/reader.js";

const NETWORK = { llm_config: { model_name: "alibaba/qwen3.8-flash" }, tools: [{ name: "front", instructions: "Help the visitor.", function: { description: "d" }, tools: ["helper"] }, { name: "helper", instructions: "Look things up.", function: { description: "d" } }] };
const MANIFEST = { brand: "Shop", networks: [{ name: "shop", hocon: "./shop.network.json" }, { name: "other", hocon: "other.network.json" }] };

/** A pretend web: address to text, or to a function that answers. Anything else is a 404. */
function web(pages) {
  const asked = [];
  const fetcher = async (url, init = {}) => {
    asked.push({ url: String(url), init });
    const page = pages[url];
    if (typeof page === "function") return page(init);
    return page === undefined ? new Response("not found", { status: 404 }) : new Response(page);
  };
  return { fetch: fetcher, asked };
}
const code = (expected) => (error) => { assert.ok(error instanceof ReadError, String(error)); assert.equal(error.code, expected, error.message); return true; };

test("any address a person might paste leads to the site's files", async () => {
  const pages = { "https://shop.example/app/agent-manifest.json": JSON.stringify(MANIFEST), "https://shop.example/app/shop.network.json": JSON.stringify(NETWORK), "https://shop.example/app/other.network.json": JSON.stringify({ ...NETWORK, tools: [{ name: "second", instructions: "x" }] }) };
  for (const address of ["https://shop.example/app/", "shop.example/app/", " https://shop.example/app ", "https://shop.example/app/index.html", "https://shop.example/app/agent-manifest.json", "https://shop.example/app/shop.network.json", "https://shop.example/app/shop", "https://shop.example/app/?x=1#top"]) {
    const site = await readSite(address, web(pages));
    assert.equal(site.network.findFrontMan(), "front", address);
    assert.equal(site.base, "https://shop.example/app/", address);
    assert.equal(site.brand, "Shop");
  }
  assert.equal((await readSite("https://shop.example/app/other", web(pages))).network.findFrontMan(), "second", "the network named in the address is the one read");
});

test("addresses that are not public web addresses are refused before anything is fetched", async () => {
  for (const address of ["", "   ", null, "javascript:alert(1)", "data:text/plain,hi", "file:///etc/passwd", "ftp://x.example/", "https://user:secret@shop.example/", "https://", "not a site", "x".repeat(3000)]) {
    const { fetch, asked } = web({});
    await assert.rejects(readSite(address, { fetch }), code("address"), String(address).slice(0, 40));
    assert.equal(asked.length, 0);
  }
});

test("reading sends no cookies and no page address", async () => {
  const { fetch, asked } = web({ "https://shop.example/agent-manifest.json": JSON.stringify(MANIFEST), "https://shop.example/shop.network.json": JSON.stringify(NETWORK) });
  await readSite("https://shop.example/", { fetch });
  for (const { init } of asked) {
    assert.equal(init.credentials, "omit");
    assert.equal(init.referrerPolicy, "no-referrer");
  }
});

test("a missing site, a broken manifest and an unnamed network each say what is wrong", async () => {
  await assert.rejects(readSite("https://none.example/", web({})), code("missing"));
  await assert.rejects(readSite("https://a.example/", web({ "https://a.example/agent-manifest.json": "<!doctype html><h1>Home</h1>" })), code("malformed"));
  await assert.rejects(readSite("https://a.example/", web({ "https://a.example/agent-manifest.json": '{"networks": []}' })), code("missing"));
  await assert.rejects(readSite("https://a.example/", web({ "https://a.example/agent-manifest.json": JSON.stringify(MANIFEST), "https://a.example/shop.network.json": "{ this is : [ not" })), code("malformed"));
  await assert.rejects(readSite("https://a.example/", web({ "https://a.example/agent-manifest.json": () => { throw new TypeError("Failed to fetch"); } })), code("unreachable"));
  await assert.rejects(readSite("https://a.example/", web({ "https://a.example/agent-manifest.json": () => new Response("", { status: 503 }) })), code("refused"));
});

test("a manifest cannot send the reader to a script or a local file", async () => {
  for (const hocon of ["javascript:alert(1)", "file:///etc/passwd", "data:application/json,{}"]) {
    const pages = web({ "https://a.example/agent-manifest.json": JSON.stringify({ networks: [{ name: "x", hocon }] }) });
    await assert.rejects(readSite("https://a.example/", pages), ReadError);
    for (const { url } of pages.asked) assert.match(url, /^https:\/\/a\.example\//);
  }
});

test("a huge file is dropped as soon as it passes the limit", async () => {
  let sent = 0;
  let cancelled = false;
  const endless = () => new Response(new ReadableStream({
    pull(controller) { sent += 65536; controller.enqueue(new Uint8Array(65536).fill(32)); },
    cancel() { cancelled = true; },
  }));
  await assert.rejects(readText("https://a.example/x", { fetch: async () => endless() }), code("big"));
  assert.ok(sent < LIMITS.bytes + 5 * 65536, `stopped after ${sent} bytes`);
  assert.equal(cancelled, true);
  const declared = async () => new Response("{}", { headers: { "content-length": "999999999" } });
  await assert.rejects(readText("https://a.example/x", { fetch: declared }), code("big"));
});

test("a site that never answers is given up on", async () => {
  const limits = { ...LIMITS, milliseconds: 40 };
  const silent = (url, { signal }) => new Promise((resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
  await assert.rejects(readText("https://a.example/x", { fetch: silent, limits }), code("slow"));
});

test("the visitor can cancel", async () => {
  const stop = new AbortController();
  const silent = (url, { signal }) => new Promise((resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
  const reading = readText("https://a.example/x", { fetch: silent, signal: stop.signal });
  stop.abort(new Error("cancelled"));
  await assert.rejects(reading, /cancelled/);
});

test("files written to cause trouble are refused quickly", () => {
  const start = performance.now();
  const deep = "[".repeat(200_000) + "]".repeat(200_000);
  assert.throws(() => parseNetwork(`{"tools": [{"name": "a", "instructions": "x"}], "z": ${deep}}`), code("malformed"));
  let nested = "1";
  for (let i = 0; i < 100; i++) nested = `[${nested}]`;
  assert.throws(() => parseNetwork(`{"tools": [{"name": "a", "instructions": "x"}], "z": ${nested}}`), code("odd"));
  const bomb = { commondefs: { replacement_strings: { a: "x".repeat(100_000) } }, tools: [{ name: "a", instructions: "{a}".repeat(100_000) }] };
  assert.throws(() => parseNetwork(JSON.stringify(bomb)), code("odd"), "10 GB of text from a 400 KB file");
  assert.throws(() => parseNetwork(JSON.stringify({ tools: Array.from({ length: 5000 }, (_, i) => ({ name: `a${i}`, instructions: "x" })) })), code("odd"));
  assert.ok(performance.now() - start < 4000, "all of them together take under four seconds");
});

test("a network without a usable agent is refused", () => {
  for (const text of ["", "null", "[]", "42", '"hello"', "{}", '{"tools": []}', '{"tools": "all"}', '{"tools": {"a": 1}}', '{"tools": [null]}', '{"tools": [{"instructions": "no name"}]}', '{"tools": [1, 2]}']) {
    assert.throws(() => parseNetwork(text), code("malformed"), text);
  }
});

test("names such as __proto__ in a file change nothing outside it", () => {
  parseNetwork('{"tools": [{"name": "__proto__", "instructions": "x", "__proto__": {"polluted": true}}, {"name": "b", "instructions": "y"}], "__proto__": {"polluted": true}}');
  assert.equal({}.polluted, undefined);
});

test("placesToLook keeps a port and drops a query", () => {
  assert.deepEqual(placesToLook("http://localhost:8080/a/?k=v"), [{ base: "http://localhost:8080/a/" }]);
});

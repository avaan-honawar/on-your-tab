import test from "node:test";
import assert from "node:assert/strict";
import { Ledger, LimitReached } from "../site/meter/src/ledger.js";
import { Gate } from "../site/meter/src/gate.js";
import { Roster } from "../site/meter/src/who.js";
import { costOf } from "../site/lib/prices.js";
import { PER_MESSAGE, byteLength, estimateTokens, messageText } from "../site/lib/tokens.js";
import { CENT, DOLLAR } from "../site/lib/money.js";

const PRICE = { input: 825_000, output: 4_125_000, cacheRead: 82_500, cacheWrite: 825_000, perCall: 0, maxOutput: 65_536, thinks: true };
const CHAT = "https://router.example/v1/chat/completions";
const sse = (chunks) => new Response(new ReadableStream({ start(c) { for (const chunk of chunks) c.enqueue(new TextEncoder().encode(typeof chunk === "string" ? chunk : `data: ${JSON.stringify(chunk)}\n\n`)); c.close(); } }), { headers: { "content-type": "text/event-stream" } });
const real = (body) => Math.max(1, Math.round(byteLength(JSON.stringify(body.messages)) / 4));

/**
 * An honest provider: keeps to the cap it is given and reports what it used.
 * `replies(body, nth)` says how many tokens it would like to write.
 */
function provider({ wants = () => 200, ignoresCap = false, silent = false, wait = 0, steady = false, tool = false, count = real } = {}) {
  const calls = [];
  const answer = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, init, body });
    if (wait) await new Promise((r) => setTimeout(r, steady ? wait : wait * Math.random()));
    init.signal?.throwIfAborted();
    const cap = ignoresCap ? Infinity : body.max_completion_tokens ?? body.max_tokens ?? Infinity;
    const wish = wants(body, calls.length);
    const output = Math.min(wish, cap);
    const text = "word ".repeat(output).trim();
    const pieces = text.match(/.{1,400}/gs) || [];
    const chunks = pieces.map((content) => ({ model: body.model, choices: [{ delta: tool ? { tool_calls: [{ index: 0, function: { arguments: content } }] } : { content } }] }));
    chunks.push({ model: body.model, choices: [{ delta: {}, finish_reason: output < wish ? "length" : "stop" }] });
    if (!silent) chunks.push({ choices: [], usage: { prompt_tokens: count(body), completion_tokens: output } });
    chunks.push("data: [DONE]\n\n");
    return sse(chunks);
  };
  return { answer, calls };
}

function setup(limitCents, options = {}) {
  const page = { fetch: options.answer, location: { host: "site.example", href: "https://site.example/" } };
  const ledger = new Ledger({ limit: limitCents === null ? Infinity : limitCents * CENT, rules: options.rules });
  const roster = new Roster();
  if (options.who) roster.identify = options.who;
  const gate = new Gate({ ledger, roster, priceOf: options.priceOf || (async () => PRICE) });
  const remove = gate.install(page);
  return { page, ledger, gate, remove };
}
const ask = (page, content = "hello", more = {}, init = {}) => page.fetch(CHAT, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model: "m", stream: true, messages: [{ role: "system", content: "s" }, { role: "user", content }], ...more }), ...init });
const read = (response) => response.text();
const as = (agent, more = {}) => ({ question: "q", agent, network: "n", site: "site.example", front: agent === "front", partner: false, ...more });

test("real usage is counted and priced to the picodollar", async () => {
  const { answer, calls } = provider({ wants: () => 200 });
  const { page, ledger } = setup(5, { answer });
  const text = await read(await ask(page));
  assert.match(text, /\[DONE\]/, "the page gets the whole reply");
  const usage = { input: real(calls[0].body), output: 200 };
  assert.equal(ledger.current.spent, costOf(PRICE, usage));
  const [line] = ledger.receipt().lines;
  assert.deepEqual([line.input, line.output, line.estimated, line.calls], [usage.input, 200, 0, 1]);
});

test("everything that is not a model call passes through untouched", async () => {
  const seen = [];
  const { page, ledger } = setup(1, { answer: async (...args) => { seen.push(args); return new Response("ok"); } });
  const init = { method: "POST", body: "x" };
  await page.fetch("https://site.example/save", init);
  await page.fetch("https://router.example/v1/models");
  await page.fetch(CHAT); // a GET
  assert.deepEqual(seen, [["https://site.example/save", init], ["https://router.example/v1/models", undefined], [CHAT, undefined]]);
  assert.equal(seen[0][1], init, "the same object, not a copy");
  assert.equal(ledger.current, null);
});

test("the visitor's key is never looked at, copied, kept or reported", async () => {
  const secret = "sk-this-must-stay-secret";
  const opened = [];
  const headers = new Proxy({}, {
    get(_, name) { opened.push(name); throw new Error(`the headers were opened (${String(name)})`); },
    ownKeys() { opened.push("keys"); throw new Error("the headers were listed"); },
    has() { opened.push("has"); throw new Error("the headers were searched"); },
    getOwnPropertyDescriptor() { opened.push("descriptor"); throw new Error("the headers were inspected"); },
  });
  let received;
  const { answer } = provider();
  const { page, ledger, gate } = setup(5, { answer: (url, init) => { received = init.headers; return answer(url, init); } });
  await read(await ask(page, "hello", {}, { headers }));
  assert.equal(received, headers, "the provider gets the very same headers");
  assert.deepEqual(opened, []);

  const events = [];
  ledger.on((event) => events.push(event));
  await read(await ask(page, "again", {}, { headers: { Authorization: `Bearer ${secret}` } }));
  const everything = JSON.stringify([ledger.receipt(), [...gate.memory], [...gate.habits], events.map(({ kind, hold }) => [kind, hold && { ...hold, question: 0 }])]);
  assert.ok(!everything.includes(secret));
});

test("a reply is capped to what the money left can buy, and the limit holds to the token", async () => {
  const { answer, calls } = provider({ wants: () => 50_000 });
  const { page, ledger } = setup(2, { answer, who: () => as("partner", { partner: true }) });
  await assert.rejects(ask(page).then(read), (error) => error instanceof LimitReached && /Stopped at your limit of 2¢/.test(error.message) && /cut off/.test(error.message));
  assert.ok(calls[0].body.max_tokens < 5000);
  const { spent } = ledger.current;
  assert.ok(spent <= 2 * CENT, "never over");
  assert.ok(spent > 1.95 * CENT, `and right up to it: ${spent / CENT}¢`);
  assert.equal(ledger.receipt().stopped.partner, true);
});

test("a call that could not fit is never sent", async () => {
  const { answer, calls } = provider();
  const { page, ledger } = setup(0.01, { answer });
  await assert.rejects(ask(page, "x".repeat(4000)), /Not started.*first step alone could cost up to/);
  assert.equal(calls.length, 0);
  assert.equal(ledger.current.spent, 0);
});

test("the site's own agent can still answer after a partner is stopped", async () => {
  const { answer, calls } = provider({ wants: (body) => (/partner/.test(body.messages[1].content) ? 100_000 : 120) });
  let who = as("front");
  const { page, ledger } = setup(3, { answer, who: () => who });
  await read(await ask(page, "a question"));
  who = as("partner agent", { partner: true, site: "partner.example" });
  await assert.rejects(ask(page, "partner work").then(read), LimitReached);
  const before = ledger.current.spent;
  who = as("front");
  const text = await read(await ask(page, "a question", { messages: [{ role: "system", content: "s" }, { role: "user", content: "a question" }, { role: "tool", tool_call_id: "1", content: "Error from partner.example: Stopped at your limit" }] }));
  assert.match(text, /word/);
  assert.equal(calls.length, 3);
  assert.ok(ledger.current.spent > before);
  assert.ok(ledger.current.spent <= 3 * CENT);
});

test("an answer cut short by the limit still reaches the visitor", async () => {
  const { answer } = provider({ wants: () => 100_000 });
  const { page, ledger } = setup(1, { answer, who: () => as("front") });
  assert.match(await read(await ask(page)), /word word/);
  assert.equal(ledger.receipt().stopped.who, "front");
  assert.ok(ledger.current.spent <= CENT);
});

test("half of a tool call is never handed over", async () => {
  const { answer } = provider({ wants: () => 100_000, tool: true });
  const { page } = setup(1, { answer, who: () => as("front") });
  await assert.rejects(ask(page).then(read), LimitReached);
});

test("many calls at once can never spend the same money twice", async () => {
  for (let round = 0; round < 60; round++) {
    const cents = [0.2, 0.5, 1, 2, 5][round % 5];
    const { answer } = provider({ wants: () => Math.floor(Math.random() * 6000), wait: 3 });
    let n = 0;
    const { page, ledger } = setup(cents, { answer, who: () => { n += 1; return as(["front", "a", "b", "c"][n % 4], { partner: n % 4 === 3 }); } });
    let worst = 0;
    ledger.on(() => { worst = Math.max(worst, ledger.current.spent + ledger.held(ledger.current)); });
    const results = await Promise.allSettled(Array.from({ length: 12 }, (_, i) => ask(page, `question ${i} ${"y".repeat(Math.floor(Math.random() * 3000))}`).then(read)));
    assert.ok(worst <= cents * CENT, `round ${round}: ${worst / CENT}¢ set aside or spent, limit ${cents}¢`);
    assert.equal(ledger.held(ledger.current), 0, "nothing stays set aside");
    for (const { reason } of results) if (reason) assert.ok(reason instanceof LimitReached, String(reason));
  }
});

test("a call waits for money another call has set aside, instead of failing", async () => {
  const { answer, calls } = provider({ wants: () => 100, wait: 10 });
  const { page, ledger } = setup(3, { answer });
  const results = await Promise.allSettled([1, 2, 3, 4].map((i) => ask(page, `q${i}`).then(read)));
  assert.deepEqual(results.map(({ status }) => status), Array(4).fill("fulfilled"));
  assert.equal(calls.length, 4);
  assert.ok(ledger.current.spent < 3 * CENT);
});

test("a waiting call can be cancelled", async () => {
  const { answer } = provider({ wants: () => 100, wait: 60, steady: true });
  const { page, ledger } = setup(1, { answer });
  const first = ask(page).then(read);
  const stop = new AbortController();
  const second = ask(page, "second", {}, { signal: stop.signal });
  setTimeout(() => stop.abort(new DOMException("time is up", "TimeoutError")), 5);
  await assert.rejects(second, { name: "TimeoutError" });
  await first;
  assert.equal(ledger.waiting.size, 0);
});

test("a provider that ignores the cap is cut off by the meter itself", async () => {
  const { answer } = provider({ wants: () => 200_000, ignoresCap: true, silent: true });
  const { page, ledger } = setup(2, { answer, who: () => as("a") });
  await assert.rejects(ask(page).then(read), LimitReached);
  assert.ok(ledger.current.spent < 2 * CENT * 1.7, `${ledger.current.spent / CENT}¢, counted on the high side`);
});

test("when a provider reports no count, the meter estimates on the high side and says so", async () => {
  const { answer, calls } = provider({ silent: true });
  const { page, ledger } = setup(5, { answer });
  await read(await ask(page, "How much is this going to cost me in the end? ".repeat(20)));
  const receipt = ledger.receipt();
  assert.equal(receipt.estimated, true);
  assert.ok(receipt.lines[0].input >= estimateTokens(JSON.stringify(calls[0].body.messages)).middle);
});

test("a provider's zero count, as in scripted checks, is not taken for a free call", async () => {
  const { page, ledger } = setup(5, { answer: async () => sse([{ choices: [{ delta: { content: "hi" } }] }, { choices: [], usage: { prompt_tokens: 0, completion_tokens: 0 } }]) });
  await read(await ask(page));
  assert.ok(ledger.current.spent > 0);
  assert.equal(ledger.receipt().estimated, true);
});

test("a refused request costs nothing, and the page sees the provider's own words", async () => {
  const { page, ledger } = setup(5, { answer: async () => new Response('{"error":"bad key"}', { status: 401 }) });
  const response = await ask(page);
  assert.equal(response.status, 401);
  assert.equal(await response.text(), '{"error":"bad key"}');
  assert.equal(ledger.current.spent, 0);
  assert.equal(ledger.held(ledger.current), 0);
});

test("a failed connection costs nothing and the error is passed on", async () => {
  const { page, ledger } = setup(5, { answer: async () => { throw new TypeError("Failed to fetch"); } });
  await assert.rejects(ask(page), { name: "TypeError", message: "Failed to fetch" });
  assert.equal(ledger.current.spent, 0);
  assert.equal(ledger.held(ledger.current), 0);
});

test("a reply that breaks off is still counted", async () => {
  const broken = () => new Response(new ReadableStream({ async pull(c) { if (!this.n) { this.n = 1; c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta: { content: "half an answer ".repeat(50) } }] })}\n\n`)); } else throw new Error("connection lost"); } }), { headers: { "content-type": "text/event-stream" } });
  const { page, ledger } = setup(5, { answer: async () => broken() });
  await assert.rejects(ask(page).then(read), /connection lost/);
  assert.ok(ledger.current.spent > 0);
  assert.equal(ledger.receipt().estimated, true);
  assert.equal(ledger.held(ledger.current), 0);
});

test("a visitor who stops the reply pays only for what came", async () => {
  const { answer } = provider({ wants: () => 4000 });
  const { page, ledger } = setup(5, { answer });
  const response = await ask(page);
  const reader = response.body.getReader();
  await reader.read();
  await reader.cancel("enough");
  assert.equal(ledger.held(ledger.current), 0);
  assert.ok(ledger.current.spent > 0 && ledger.current.spent < 1.7 * CENT);
});

test("the next step of the same agent is held at its real size, not four times too much", async () => {
  const { answer } = provider({ wants: () => 50 });
  const { page, gate } = setup(50, { answer });
  const messages = [{ role: "system", content: "Answer the visitor. ".repeat(400) }, { role: "user", content: "hello" }];
  await read(await ask(page, "", { messages }));
  const body = { model: "m", messages: [...messages, { role: "assistant", content: "hi" }, { role: "user", content: "more" }] };
  const size = gate.sizeUp(CHAT, body);
  const actual = real(body);
  assert.ok(size.most >= actual, "still a ceiling");
  assert.ok(size.most < actual * 1.1, `${size.most} against ${actual}`);
});

test("a page the agent reads again and again is held at the size the provider counted", async () => {
  const { answer } = provider({ wants: () => 60 });
  const { page, gate } = setup(100, { answer });
  const page1 = "09:00 Kestrel, round the lighthouse, 45 minutes, 4 places left\n".repeat(80);
  const messages = [{ role: "system", content: "Compare every sailing. ".repeat(60) }, { role: "user", content: "a boat for two" }];
  let previous = 0;
  for (let step = 0; step < 5; step++) {
    const body = { model: "m", messages: [...messages] };
    const size = gate.sizeUp(CHAT, body);
    assert.ok(size.most >= real(body), `step ${step}: still a ceiling`);
    if (step > 1) assert.ok(size.most - previous < 2 * (real(body) - previous), `step ${step}: ${size.most - previous} held for ${real(body) - previous} new tokens`);
    previous = real(body);
    await read(await ask(page, "", { messages: [...messages] }));
    messages.push({ role: "assistant", content: `note ${step} ${"word ".repeat(55)}`, tool_calls: [{ id: `call_${step}`, type: "function", function: { name: "timetable", arguments: "{}" } }] }, { role: "tool", tool_call_id: `call_${step}`, name: "timetable", content: page1 });
  }
});

test("the limit holds even if every single byte were a token", async () => {
  // The worst tokenizer there can be, and an agent that sends long, changing texts.
  const worst = (body) => body.messages.reduce((sum, message) => sum + byteLength(messageText(message)) + PER_MESSAGE, 0);
  for (let round = 0; round < 40; round++) {
    const cents = [0.5, 1, 2, 5, 9][round % 5];
    const { answer } = provider({ wants: () => 20 + Math.floor(Math.random() * 900), count: worst });
    const { page, ledger } = setup(cents, { answer, who: () => as(round % 2 ? "front" : "a") });
    const messages = [{ role: "system", content: "s".repeat(Math.floor(Math.random() * 3000)) }, { role: "user", content: "go" }];
    for (let step = 0; step < 14; step++) {
      let reply;
      try { reply = await read(await ask(page, "", { messages: [...messages] })); } catch (error) { assert.ok(error instanceof LimitReached, String(error)); break; }
      const said = [...reply.matchAll(/"content":"([^"]*)"/g)].map((match) => match[1]).join("");
      // The same tokenizer reads the reply back, so a reply of n tokens is n bytes long.
      messages.push({ role: "assistant", content: said.slice(0, reply.match(/"completion_tokens":(\d+)/)[1]) }, { role: "user", content: Math.random() < 0.4 ? "again" : "é漢x".repeat(Math.floor(Math.random() * 400)) });
    }
    assert.ok(ledger.current.spent <= cents * CENT, `round ${round}: ${ledger.current.spent / CENT}¢ of ${cents}¢`);
    assert.equal(ledger.current.overrun, 0);
  }
});

test("a provider that refuses the added options is asked again its own way", async () => {
  const bodies = [];
  const { answer } = provider();
  const fussy = async (url, init) => {
    const body = JSON.parse(init.body);
    bodies.push(body);
    if (body.stream_options) return new Response('{"error":"Unrecognized request argument: stream_options"}', { status: 400 });
    if (body.max_tokens) return new Response(`{"error":"Unsupported parameter: 'max_tokens'. Use 'max_completion_tokens' instead."}`, { status: 400 });
    return answer(url, init);
  };
  const { page } = setup(5, { answer: fussy });
  assert.equal((await ask(page)).status, 200);
  assert.equal(bodies.length, 3);
  assert.ok(bodies[2].max_completion_tokens && !bodies[2].max_tokens && !bodies[2].stream_options);
  await ask(page, "again");
  assert.equal(bodies.length, 4, "it remembers");
});

test("another 400 is passed on as it is, after one plainer try", async () => {
  const bodies = [];
  const { page, ledger } = setup(5, { answer: async (url, init) => { bodies.push(JSON.parse(init.body)); return new Response("context too long", { status: 400 }); } });
  const response = await ask(page);
  assert.equal(await response.text(), "context too long");
  assert.equal(bodies.length, 2);
  assert.ok(bodies[0].stream_options && !bodies[1].stream_options);
  assert.equal(ledger.current.spent, 0);
  await ask(page, "again");
  assert.ok(bodies[2].stream_options, "the count was not the trouble, so it is asked for again");
});

test("a provider that refuses the count without saying so still gets a plain request", async () => {
  const bodies = [];
  const { answer } = provider({ silent: true });
  const { page, ledger } = setup(5, { answer: async (url, init) => {
    const body = JSON.parse(init.body);
    bodies.push(body);
    return body.stream_options ? new Response("Bad request", { status: 422 }) : answer(url, init);
  } });
  await read(await ask(page));
  await read(await ask(page, "again"));
  assert.equal(bodies.length, 3, "it remembers");
  assert.ok(bodies.every((body) => body.max_tokens), "the cap is never given up");
  assert.ok(ledger.receipt().estimated);
});

test("a site's own shorter cap is kept", async () => {
  const { answer, calls } = provider();
  const { page } = setup(5, { answer });
  await read(await ask(page, "x", { max_tokens: 60 }));
  assert.equal(calls[0].body.max_tokens, 60);
});

test("with no limit, the request is sent without a cap", async () => {
  const { answer, calls } = provider();
  const { page, ledger } = setup(null, { answer });
  await read(await ask(page));
  assert.equal(calls[0].body.max_tokens, undefined);
  assert.ok(ledger.current.spent > 0, "it still counts");
});

test("without a price, a limit cannot be kept, so nothing is sent", async () => {
  const { answer, calls } = provider();
  const { page, ledger } = setup(5, { answer, priceOf: async () => null });
  await assert.rejects(ask(page), /no price for the model “m”/);
  assert.equal(calls.length, 0);
  ledger.setLimit(Infinity);
  await read(await ask(page));
  assert.equal(calls.length, 1);
});

test("a request the meter cannot read is not sent past a limit", async () => {
  let sent = 0;
  const { page } = setup(5, { answer: async () => { sent += 1; return new Response(""); } });
  await assert.rejects(page.fetch(CHAT, { method: "POST", body: new ReadableStream() }), /could not read this request/);
  await assert.rejects(page.fetch(CHAT, { method: "POST", body: "not json" }), /could not read this request/);
  assert.equal(sent, 0);
});

test("other ways of sending a request are metered too", async () => {
  const { answer } = provider();
  const direct = async (input, init) => (input instanceof Request ? answer(input.url, { body: await input.text(), headers: input.headers }) : answer(input, init));
  const { page, ledger } = setup(5, { answer: direct });
  const body = JSON.stringify({ model: "m", stream: true, messages: [{ role: "user", content: "hi" }] });
  await read(await page.fetch(new Request(CHAT, { method: "POST", body })));
  await read(await page.fetch(new URL(CHAT), { method: "POST", body: new TextEncoder().encode(body) }));
  await read(await page.fetch(CHAT, { method: "POST", body: new Blob([body]) }));
  assert.equal(ledger.receipt().calls + (ledger.questions.length - 1), 3);
});

test("a reply that is not streamed is counted too", async () => {
  const { page, ledger } = setup(5, { answer: async () => Response.json({ choices: [{ message: { content: "hi" }, finish_reason: "stop" }], usage: { prompt_tokens: 30, completion_tokens: 5 } }) });
  const response = await ask(page, "x", { stream: false });
  assert.equal((await response.json()).choices[0].message.content, "hi");
  assert.equal(ledger.current.spent, costOf(PRICE, { input: 30, output: 5 }));
});

test("if a provider says it charged more, the meter believes it", async () => {
  const { page, ledger } = setup(5, { answer: async () => sse([{ choices: [{ delta: { content: "hi" } }] }, { choices: [], usage: { prompt_tokens: 30, completion_tokens: 5, cost: 0.002 } }]) });
  await read(await ask(page));
  assert.equal(ledger.current.spent, 0.2 * CENT);
});

test("the amount a provider says it billed is used as it is", async () => {
  const bill = async (usage) => {
    const { page, ledger } = setup(5, { answer: async () => sse([{ choices: [{ delta: { content: "hi" } }] }, { choices: [], usage: { prompt_tokens: 30_000, completion_tokens: 500, ...usage } }]) });
    await read(await ask(page));
    return ledger.current.spent;
  };
  const listed = costOf(PRICE, { input: 30_000, output: 500 });
  assert.equal(await bill({}), listed);
  // Otari's own amount, below and above the public price.
  assert.equal(await bill({ cost_usd: "0.000321", pricing_source: "deployment" }), Math.round(0.0321 * CENT));
  assert.equal(await bill({ cost_usd: "0.040000" }), Math.round(4 * CENT));
  // OpenRouter's, when it is the whole charge, and when it is only the fee.
  assert.equal(await bill({ cost: 0.0004, is_byok: false }), Math.round(0.04 * CENT));
  assert.equal(await bill({ cost: 0.0004, is_byok: true, cost_details: { upstream_inference_cost: 0.002 } }), Math.round(0.24 * CENT));
  assert.equal(await bill({ cost: 0.0000001 }), listed, "a part of the bill never lowers it");
  assert.equal(await bill({ cost_usd: "free!" }), listed);
  assert.equal(await bill({ cost_usd: "-1.000000" }), listed);
});

test("a provider that charges twice the public price is held to the same limit", async () => {
  const count = (body) => Math.ceil(JSON.stringify(body.messages).length / 4);
  const twice = async (url, init) => {
    const body = JSON.parse(init.body);
    const usage = { input: count(body), output: body.max_tokens };
    const cost = (2 * costOf(PRICE, usage)) / DOLLAR;
    return sse([{ choices: [{ delta: { content: "word ".repeat(200) }, finish_reason: "length" }] }, { choices: [], usage: { prompt_tokens: usage.input, completion_tokens: usage.output, cost_usd: cost.toFixed(6) } }]);
  };
  const { page, ledger } = setup(3, { answer: twice, who: () => as("helper") });
  // The first call is asked to stay small, as most are. From then on its real price is known.
  await read(await ask(page, "hello", { max_tokens: 40 }));
  const first = ledger.current.spent;
  assert.ok(first > 0);
  for (let i = 0; i < 40; i++) {
    try { await read(await ask(page, `question ${i} ${"x".repeat(400)}`)); } catch (error) { assert.ok(error instanceof LimitReached); break; }
  }
  assert.ok(ledger.current.stopped, "it was stopped");
  assert.ok(ledger.current.spent > first);
  assert.ok(ledger.current.spent <= 3 * CENT + 1e6, `${ledger.current.spent / CENT} cents`);
});

test("lowering the limit during a question takes effect at once", async () => {
  const { answer } = provider({ wants: () => 500 });
  const { page, ledger } = setup(50, { answer, who: () => as("a") });
  await read(await ask(page));
  ledger.setLimit(ledger.current.spent);
  await assert.rejects(ask(page), LimitReached);
  assert.throws(() => ledger.setLimit(-1), TypeError);
  assert.throws(() => ledger.setLimit(NaN), TypeError);
});

test("a stand-in answers instead of the network, and is metered the same way", async () => {
  const { answer } = provider();
  const { page, ledger, gate } = setup(5, { answer: async () => { throw new Error("the network was used"); } });
  const remove = gate.standIn("https://router.example/", answer);
  await read(await ask(page));
  assert.ok(ledger.current.spent > 0);
  remove();
  await assert.rejects(ask(page), /the network was used/);
});

test("the gate can be taken away again", async () => {
  const { answer } = provider();
  const { page, ledger, remove } = setup(5, { answer });
  remove();
  assert.equal(page.fetch, answer);
  await ask(page);
  assert.equal(ledger.current, null);
});

test("agents on a page with another runtime are told apart by what they are told", () => {
  const roster = new Roster();
  const page = { location: { host: "site.example" } };
  const say = (system, last) => roster.identify({ messages: [{ role: "system", content: system }, { role: last, content: "x" }] }, CHAT, page);
  const a = say("You greet visitors.", "user");
  const b = say("You look things up.", "user");
  const c = say("You greet visitors.", "tool");
  const d = say("You greet visitors.", "user");
  assert.deepEqual([a.front, b.front, c.front], [true, false, true]);
  assert.equal(a.question, b.question);
  assert.equal(a.question, c.question);
  assert.notEqual(a.question, d.question, "a new message from the visitor is a new question");
});

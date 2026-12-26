// The gate: every model call the page makes passes through here.
//
// It replaces the page's fetch() with one that looks only at requests to a chat endpoint
// (".../chat/completions"). Everything else goes straight through, untouched. The
// visitor's key travels in the request's headers. This file never looks inside them: it
// hands the same headers object on, unopened.

import { estimateRequest, estimateTokens, mostTokensInMessage, mostTokensInTools } from "../../lib/tokens.js";
import { readUsage } from "../../lib/prices.js";
import { fingerprint } from "./who.js";

const CHAT = /\/chat\/completions\/?$/;
// How far past its cap a reply may run before the meter cuts the stream itself. Only
// matters for a provider that ignores the cap. The meter's count is an estimate, so a
// provider that keeps to the cap must not be cut by mistake.
const SLACK = 1.15;

export class Gate {
  constructor({ ledger, roster, priceOf }) {
    this.ledger = ledger;
    this.roster = roster;
    this.priceOf = priceOf; // async (model, endpoint) => price or null
    this.standIns = new Map(); // address prefix -> function that answers instead of the network
    this.habits = new Map(); // host -> what its API accepts
    this.memory = new Map(); // fingerprint of a conversation -> real size of its prompt
    this.next = null;
  }

  /** Put the gate in front of a page's fetch(). Returns a function that takes it away. */
  install(page = globalThis) {
    const original = page.fetch;
    this.next = (input, init) => this.standInFor(input)?.(input, init) ?? original.call(page, input, init);
    const gated = (input, init) => this.pass(input, init);
    page.fetch = gated;
    return () => { if (page.fetch === gated) page.fetch = original; };
  }

  /** Answer an address on this page instead of on the network. For tests and simulations. */
  standIn(prefix, answer) {
    this.standIns.set(prefix, answer);
    return () => this.standIns.delete(prefix);
  }

  standInFor(input) {
    if (!this.standIns.size) return null;
    const address = addressOf(input);
    for (const [prefix, answer] of this.standIns) if (address.startsWith(prefix)) return answer;
    return null;
  }

  pass(input, init) {
    const address = addressOf(input);
    const method = String(init?.method || (typeof input === "object" && input?.method) || "GET").toUpperCase();
    if (method !== "POST" || !CHAT.test(pathOf(address))) return this.next(input, init);
    return this.meter(address, input, init);
  }

  async meter(address, input, init = {}) {
    // Everything up to the first "await" runs before any other code on the page can, so
    // the runtime's trace still ends with this very call.
    const readable = typeof init.body === "string" ? init.body : null;
    let body = parse(readable);
    let asker = body ? this.roster.identify(body, address) : null;
    if (!body) {
      body = parse(await textOf(input, init));
      if (!body) throw new Error("On Your Tab could not read this request, so it was not sent. A limit only works when every call can be counted.");
      asker = this.roster.identify(body, address);
    }
    const signal = init.signal || (typeof input === "object" ? input?.signal : undefined);
    const { ledger } = this;
    const question = ledger.question(asker.question);
    const price = await this.priceOf(body.model, address);
    if (!price) {
      if (question.limit !== Infinity) {
        ledger.tell("unpriced", { model: String(body.model || "") });
        throw new Error(`On Your Tab has no price for the model “${String(body.model || "").slice(0, 80)}”, so it cannot keep your limit. Nothing was sent. Enter the model's price in the meter, or turn the limit off.`);
      }
      ledger.tell("unpriced", { model: String(body.model || "") });
    }
    const size = this.sizeUp(address, body);
    const request = {
      asker, model: String(body.model || ""), price: price || FREE, signal,
      inputMost: size.most, inputAbout: size.about, asked: positive(body.max_completion_tokens) || positive(body.max_tokens),
    };
    const hold = await ledger.hold(question, request);
    try {
      const response = await this.send(address, input, init, body, hold);
      return await this.watch(response, body, hold, size);
    } catch (error) {
      // Nothing came back. A request that failed or was cancelled before a reply began is
      // counted as sent only when it was cancelled, because the provider may have started.
      ledger.settle(hold, signal?.aborted ? this.guess(body, 0) : null, { source: "estimate" });
      throw error;
    }
  }

  // --- how big is this request? --------------------------------------------------------

  /**
   * The most tokens the prompt can be, and about how many it is. When an agent takes its
   * next step, it sends the same messages again with a few more at the end. The provider
   * has already counted the first part, so only the new part is held at the ceiling.
   */
  sizeUp(address, body) {
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const start = fingerprint(`${address}\n${body.model}\n${JSON.stringify(body.tools || [])}`);
    let known = null;
    let print = start;
    const prints = [];
    messages.forEach((message, i) => {
      print = fingerprint(`${print}\n${JSON.stringify(message)}`);
      prints.push(print);
      const seen = this.memory.get(print);
      if (seen) known = { after: i + 1, tokens: seen };
    });
    const about = estimateRequest(body).middle;
    if (!known) {
      const most = messages.reduce((sum, message) => sum + mostTokensInMessage(message), 0) + mostTokensInTools(body.tools);
      return { most, about, print };
    }
    const fresh = messages.slice(known.after);
    return {
      most: known.tokens + fresh.reduce((sum, message) => sum + mostTokensInMessage(message), 0),
      about: known.tokens + fresh.reduce((sum, message) => sum + estimateRequest({ messages: [message] }).middle, 0),
      print,
    };
  }

  remember(print, tokens) {
    this.memory.set(print, tokens);
    if (this.memory.size > 400) this.memory.delete(this.memory.keys().next().value);
  }

  // --- sending -------------------------------------------------------------------------

  /**
   * Send the request with two small additions: a cap on the reply, so the provider itself
   * stops when the money set aside runs out, and a request to report token counts.
   * If a provider refuses one of them, send it again the way that provider wants it.
   */
  async send(address, input, init, body, hold) {
    const host = hostOf(address);
    const habit = this.habits.get(host) || { cap: /(^|\.)(openai|groq)\.com$/.test(host) ? "max_completion_tokens" : "max_tokens", count: true };
    this.habits.set(host, habit);
    for (let attempt = 0; ; attempt++) {
      const changed = { ...body };
      if (Number.isFinite(hold.reply)) {
        const field = positive(body.max_completion_tokens) ? "max_completion_tokens" : positive(body.max_tokens) ? "max_tokens" : habit.cap;
        changed[field] = hold.reply;
      }
      if (body.stream && habit.count) changed.stream_options = { ...body.stream_options, include_usage: true };
      const response = await this.forward(input, init, JSON.stringify(changed));
      if (response.status !== 400 && response.status !== 422) return response;
      const text = await response.text();
      const again = attempt < 2 && this.adjust(habit, text, body);
      if (!again) return new Response(text, { status: response.status, statusText: response.statusText, headers: response.headers });
    }
  }

  adjust(habit, refusal, body) {
    if (habit.count && /stream_options|include_usage/.test(refusal)) { habit.count = false; return true; }
    if (positive(body.max_tokens) || positive(body.max_completion_tokens)) return false;
    if (habit.cap === "max_tokens" && /max_completion_tokens|max_tokens/.test(refusal)) { habit.cap = "max_completion_tokens"; return true; }
    if (habit.cap === "max_completion_tokens" && /max_completion_tokens/.test(refusal)) { habit.cap = "max_tokens"; return true; }
    return false;
  }

  forward(input, init, body) {
    // The headers go along as the same object. They are not opened, copied or kept.
    if (typeof Request === "function" && input instanceof Request) return this.next(new Request(input, { ...init, body }), undefined);
    return this.next(input, { ...init, body });
  }

  // --- reading the reply ---------------------------------------------------------------

  async watch(response, body, hold, size) {
    const { ledger } = this;
    if (!response.ok) {
      ledger.settle(hold, null); // a refused request is not charged
      return response;
    }
    const type = response.headers.get("content-type") || "";
    if (!response.body || (/json/i.test(type) && !body.stream)) {
      const text = await response.text();
      const reply = parse(text);
      this.close(hold, size, body, readUsage(reply?.usage), JSON.stringify(reply?.choices ?? text), reply?.choices?.[0]?.finish_reason);
      return new Response(text, { status: response.status, statusText: response.statusText, headers: response.headers });
    }
    return new Response(this.meterStream(response.body, body, hold, size), { status: response.status, statusText: response.statusText, headers: response.headers });
  }

  meterStream(source, body, hold, size) {
    const reader = source.getReader();
    const tally = new Tally();
    let finished = false;
    const finish = (extra) => {
      if (finished) return null;
      finished = true;
      return this.close(hold, size, body, tally.usage, tally.output, tally.reason, extra);
    };
    return new ReadableStream({
      pull: async (controller) => {
        try {
          const { value, done } = await reader.read();
          if (done) {
            const cut = finish();
            if (cut) controller.error(cut);
            else controller.close();
            return;
          }
          tally.read(value);
          this.ledger.live(hold, tally.tokens);
          if (hold.byMoney && tally.tokens > hold.reply * SLACK && !tally.usage) {
            reader.cancel().catch(() => {});
            controller.error(finish({ forced: true }));
            return;
          }
          controller.enqueue(value);
        } catch (error) {
          finish({ broken: true });
          controller.error(error);
        }
      },
      cancel: (reason) => {
        finish({ broken: true });
        return reader.cancel(reason);
      },
    });
  }

  /**
   * A reply is complete: write down its cost. Returns an error when the reply was cut
   * because the money set aside for it ran out, unless it is an answer that the visitor
   * can still read as far as it got.
   */
  close(hold, size, body, usage, output, reason, { forced = false, broken = false } = {}) {
    if (usage) this.remember(size.print, usage.input);
    const cut = forced || (hold.byMoney && reason === "length" && !broken);
    const stopped = this.ledger.settle(hold, usage || this.guess(body, output), { source: usage ? "provider" : "estimate", cut });
    const readable = hold.asker.front && !forced && !/"arguments"|\u0000call/.test(output);
    return readable ? null : stopped;
  }

  /** When a provider reports no count, count here, on the high side. */
  guess(body, output) {
    return { input: estimateRequest(body).high, output: typeof output === "string" ? estimateTokens(output).high : 0, cached: 0, stored: 0, charged: null };
  }
}

/** Reads a streamed reply as it passes: its text for a running count, then the real count. */
class Tally {
  constructor() {
    this.decoder = new TextDecoder();
    this.rest = "";
    this.output = "";
    this.tokens = 0;
    this.usage = null;
    this.reason = null;
  }

  read(bytes) {
    this.rest += this.decoder.decode(bytes, { stream: true });
    let end;
    while ((end = this.rest.indexOf("\n")) >= 0) {
      const line = this.rest.slice(0, end).trim();
      this.rest = this.rest.slice(end + 1);
      if (line.startsWith("data:")) this.event(line.slice(5).trim());
    }
    if (this.rest.length > 2_000_000) this.rest = ""; // no line is this long
  }

  event(text) {
    if (!text || text === "[DONE]") return;
    const chunk = parse(text);
    if (!chunk) return;
    this.usage = readUsage(chunk.usage || chunk.x_groq?.usage) || this.usage;
    const choice = chunk.choices?.[0];
    if (choice?.finish_reason) this.reason = choice.finish_reason;
    const delta = choice?.delta;
    if (!delta) return;
    let added = "";
    for (const part of [delta.content, delta.reasoning, delta.reasoning_content, delta.refusal]) if (typeof part === "string") added += part;
    for (const call of Array.isArray(delta.tool_calls) ? delta.tool_calls : []) added += `\u0000call${call?.function?.name || ""}${call?.function?.arguments || ""}`;
    if (!added) return;
    this.output += added;
    this.tokens += estimateTokens(added.replaceAll("\u0000call", "")).middle;
  }
}

const FREE = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, perCall: 0, maxOutput: null, thinks: false };
const positive = (value) => (Number.isSafeInteger(value) && value > 0 ? value : null);

function parse(text) {
  if (typeof text !== "string") return null;
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" ? value : null;
  } catch { return null; }
}

function addressOf(input) {
  const raw = typeof input === "string" ? input : input?.href || input?.url || String(input);
  try { return new URL(raw, globalThis.location?.href).href; } catch { return String(raw); }
}
const pathOf = (address) => { try { return new URL(address).pathname; } catch { return ""; } };
const hostOf = (address) => { try { return new URL(address).hostname; } catch { return ""; } };

/** A body that is not plain text, read once. */
async function textOf(input, init) {
  const { body } = init;
  if (typeof body === "string") return body;
  if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) return new TextDecoder().decode(body);
  if (typeof Blob === "function" && body instanceof Blob) return body.text();
  if (body == null && typeof Request === "function" && input instanceof Request) return input.clone().text();
  return null;
}

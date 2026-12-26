// Who is asking? Finds the agent, network and site behind a model call.
//
// The official runtime writes each step to a trace, and the page can read it. Just before
// it sends a model call it opens a "model_call" entry, whose parents lead to the agent, to
// the partner site it belongs to, and to the visitor's question. Other runtimes have no
// such trace, so there the system prompt tells one agent from another.

const FRESH = 250; // milliseconds between the trace entry and the request

export class Roster {
  constructor() {
    this.traces = new Set();
    this.strangers = new Map();
    this.count = 0;
  }

  /** Follow a runtime's trace. The official runtime's own is found without asking. */
  watch(trace) {
    if (trace?.events && trace?.spans) this.traces.add(trace);
  }

  /**
   * Must run in the same tick as the request, while the trace's last entry is still the
   * call being sent.
   */
  identify(body, endpoint, page = globalThis) {
    this.watch(page.__nsweb?.trace);
    let newest = null;
    for (const trace of this.traces) {
      const event = trace.events[trace.events.length - 1];
      if (event?.kind !== "model_call" || event.phase !== "start" || !sameAddress(event.endpoint, endpoint)) continue;
      if (performance.now() - event.t > FRESH) continue;
      if (!newest || event.t > newest.event.t) newest = { trace, event };
    }
    return newest ? fromTrace(newest.trace, newest.event) : this.stranger(body, page);
  }

  stranger(body, page) {
    const messages = Array.isArray(body?.messages) ? body.messages : [];
    const prompt = messages.find((message) => message?.role === "system" || message?.role === "developer")?.content;
    const print = fingerprint(typeof prompt === "string" ? prompt : JSON.stringify(prompt ?? ""));
    if (!this.strangers.has(print)) this.strangers.set(print, this.strangers.size + 1);
    const number = this.strangers.get(print);
    // The first agent seen is the one the visitor talks to. When its last message is the
    // visitor's, and not a tool's answer, a new question has started.
    const front = number === 1;
    if (front && messages[messages.length - 1]?.role === "user") this.count += 1;
    return { question: `page-${this.count}`, agent: front ? "assistant" : `agent ${number}`, network: "", site: page.location?.host || "this page", front, partner: false };
  }
}

function sameAddress(a, b) {
  if (a === b) return true;
  try { return new URL(a, globalThis.location?.href).href === b; } catch { return false; }
}

function fromTrace(trace, event) {
  let span = trace.spans.get(event.parent);
  const agent = span?.kind === "agent" ? span : null;
  let partner = null;
  let root = span;
  for (let hops = 0; span && hops < 200; hops++) {
    if (span.kind === "remote_call" && !partner) partner = span;
    root = span;
    span = trace.spans.get(span.parent);
  }
  return {
    question: `${root?.id || "run"}@${Math.round(root?.startedAt || 0)}`,
    agent: String(agent?.agent || "assistant"),
    network: String(agent?.network || ""),
    site: String(partner?.peerOrigin || agent?.origin || event.origin || ""),
    brand: partner?.brand ? String(partner.brand).slice(0, 60) : "",
    front: Boolean(agent?.isTopFrontMan),
    partner: Boolean(partner),
  };
}

/** A short, one-way fingerprint, for telling texts apart without keeping them. */
export function fingerprint(text) {
  let a = 0x811c9dc5;
  let b = 0x1b873593;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 0x01000193);
    b = Math.imul(b + code, 0x85ebca6b) ^ (b >>> 13);
  }
  return `${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}-${text.length}`;
}

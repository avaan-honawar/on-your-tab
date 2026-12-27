// The ledger: what each question has cost, and whether the next step may start.
//
// The rule is simple. Before a model call is sent, enough money for the worst it could
// cost is set aside. If that much is not left, the call is not sent. When the reply is
// complete, the real cost is written down and the rest is released. Several calls can run
// at once, so money that is set aside counts as gone until it is released.

import { formatLimit, formatMoney } from "../../lib/money.js";
import { costOf, mostForInput, mostPerOutputToken } from "../../lib/prices.js";

export const RULES = {
  longestReply: 16_384, // tokens a single reply may reserve, unless the site asked for less
  shortestReply: 48, // not worth starting a reply that would be cut before this
  roomyReply: 1024, // with other calls running, wait for their money rather than accept less
  growth: 700, // tokens the front agent's last request may grow by before it answers
  lastAnswer: 350, // tokens kept so the site's own agent can still answer
  mostKept: 0.3, // but never more than this share of the limit
};

/** Thrown instead of sending a model call. The message is written for the visitor. */
export class LimitReached extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = "LimitReached";
    Object.assign(this, details);
  }
}

function newQuestion(id, limit) {
  return { id, limit, startedAt: Date.now(), endedAt: null, spent: 0, holds: new Set(), lines: new Map(), front: null, stopped: null, calls: 0, overrun: 0 };
}

export class Ledger {
  constructor({ limit = Infinity, rules = {} } = {}) {
    this.rules = { ...RULES, ...rules };
    this.questions = [];
    this.current = null;
    this.listeners = new Set();
    this.waiting = new Set();
    this.setLimit(limit);
  }

  // --- the limit ---------------------------------------------------------------------

  /** The most one question may cost, in picodollars. Infinity means no limit. */
  setLimit(limit) {
    if (typeof limit !== "number" || Number.isNaN(limit) || limit < 0) throw new TypeError("A limit is an amount of money, zero or more.");
    this.limit = limit;
    if (this.current && !this.current.endedAt) this.current.limit = limit;
    this.wake();
    this.tell("limit");
  }

  // --- questions ---------------------------------------------------------------------

  /** The question with this id, started now if it is new. */
  question(id, { simulated = false } = {}) {
    let found = this.questions.find((question) => question.id === id);
    if (found && simulated) found.simulated = true;
    if (!found) {
      if (this.current && !this.current.endedAt) this.current.endedAt = Date.now();
      found = newQuestion(id, this.limit);
      found.simulated = simulated; // no AI model is called and no money is spent
      this.questions.push(found);
      while (this.questions.length > 30) this.questions.shift();
      this.current = found;
      this.tell("question");
    }
    return found;
  }

  held(question) {
    let sum = 0;
    for (const hold of question.holds) sum += hold.money;
    return sum;
  }

  /** What the visitor sees now: money spent, plus the running calls as they stand. */
  running(question = this.current) {
    if (!question) return 0;
    let sum = question.spent;
    for (const hold of question.holds) sum += hold.live;
    return Math.min(sum, Math.max(question.limit, question.spent));
  }

  /**
   * Money that only the site's own front agent may use, so that when a partner or a helper
   * is stopped, the visitor still gets an answer.
   */
  kept(question, asker) {
    if (asker.front || !question.front || question.limit === Infinity) return 0;
    const { price, next } = question.front;
    const input = next + this.rules.growth;
    const want = mostForInput(price, input) + this.rules.lastAnswer * mostPerOutputToken(price, input);
    return Math.min(want, Math.floor(question.limit * this.rules.mostKept));
  }

  /** Decide on one call: { go, reply, byMoney }, { wait } or { stop, needed, left }. */
  decide(question, { asker, price, inputMost, asked }) {
    if (question.limit === Infinity) return { go: true, reply: asked || Infinity, money: Infinity, byMoney: false };
    const inFlight = question.holds.size > 0;
    const each = mostPerOutputToken(price, inputMost);
    const sending = mostForInput(price, inputMost);
    const left = question.limit - question.spent - this.held(question) - this.kept(question, asker);
    // A free model needs no cap on its replies.
    if (each === 0 && left >= sending) return { go: true, reply: asked || Infinity, money: sending, byMoney: false };
    const want = Math.min(asked || Infinity, price.maxOutput || Infinity, this.rules.longestReply);
    const affordable = each > 0 ? Math.floor((left - sending) / each) : -1;
    const reply = Math.min(want, affordable);
    if (inFlight && reply < Math.min(want, this.rules.roomyReply)) return { wait: true };
    if (reply >= Math.min(want, this.rules.shortestReply)) return { go: true, reply, money: sending + reply * each, byMoney: affordable < want };
    return { stop: true, needed: sending + Math.min(want, this.rules.shortestReply) * each, left: Math.max(0, left) };
  }

  /**
   * Set money aside for one call. Resolves to the hold, waits while other calls have the
   * money, or throws LimitReached. Nothing between the decision and the hold can yield, so
   * two calls can never be given the same money.
   */
  async hold(question, request) {
    for (;;) {
      request.signal?.throwIfAborted?.();
      const decision = this.decide(question, request);
      if (decision.wait) {
        await this.change(request.signal);
        continue;
      }
      if (decision.stop) throw this.stop(question, request, decision);
      const { asker, price, list = price, seller = "", inputAbout } = request;
      const hold = { question, asker, price, list, seller, model: request.model, money: decision.money, reply: decision.reply, byMoney: decision.byMoney, live: 0, liveOutput: 0, inputAbout };
      question.holds.add(hold);
      question.calls += 1;
      const line = this.line(question, asker);
      line.calls += 1;
      line.active += 1;
      this.live(hold, 0);
      this.tell("start", { hold });
      return hold;
    }
  }

  /** Resolves when money is released or the limit changes, rejects if the caller gives up. */
  change(signal) {
    return new Promise((resolve, reject) => {
      const done = () => { this.waiting.delete(done); signal?.removeEventListener("abort", quit); resolve(); };
      const quit = () => { this.waiting.delete(done); reject(signal.reason); };
      this.waiting.add(done);
      signal?.addEventListener("abort", quit, { once: true });
    });
  }

  wake() {
    for (const done of [...this.waiting]) done();
  }

  /** Record who was stopped, and return the error that says so. */
  stop(question, { asker, model = "" }, { needed = 0, left = 0, midReply = false } = {}) {
    const line = this.line(question, asker);
    line.stopped = true;
    // The first stop is the one that matters: a later one only follows from it.
    question.stopped ??= { asker: line.key, who: line.agent, site: line.site, partner: line.partner, needed, left, midReply, at: question.spent, when: Date.now() };
    this.tell("stop");
    const limit = formatLimit(question.limit);
    let message = `Stopped at your limit of ${limit} a question. ${formatMoney(question.spent)} was spent, and `;
    message += midReply ? "this reply was cut off there." : "the next step could have gone over it.";
    if (question.spent === 0 && !midReply) message = `Not started. With ${model || "this model"}, the first step alone could cost up to ${formatMoney(needed)}, and your limit is ${limit} a question. Raise the limit or choose a cheaper model.`;
    return new LimitReached(`${message} (On Your Tab)`, { limit: question.limit, spent: question.spent, needed });
  }

  // --- while a call runs, and when it ends -------------------------------------------

  /** Show a running call: its request, plus the reply so far. Never more than was set aside. */
  live(hold, outputTokens) {
    if (!hold.question.holds.has(hold)) return;
    hold.liveOutput = outputTokens;
    hold.live = Math.min(hold.money, costOf(hold.price, { input: hold.inputAbout, output: outputTokens }));
    this.line(hold.question, hold.asker).live = this.liveOf(hold.question, hold.asker);
    this.tell("live", { hold });
  }

  liveOf(question, asker) {
    const key = lineKey(asker);
    let sum = 0;
    for (const hold of question.holds) if (lineKey(hold.asker) === key) sum += hold.live;
    return sum;
  }

  /**
   * Write down what a call really cost and release the rest.
   * usage: { input, output, cached, stored } in tokens, and { charged, exact } in money.
   * source: "provider" when the provider counted them, "estimate" when it did not. Null
   * usage means no charge.
   * With `cut`, the reply ran out of money part way: returns the error that says so.
   */
  settle(hold, usage, { source = "provider", cut = false } = {}) {
    const { question, asker, price } = hold;
    if (!question.holds.delete(hold)) return null;
    const line = this.line(question, asker);
    line.active -= 1;
    line.live = this.liveOf(question, asker);
    hold.cost = 0;
    hold.cut = cut;
    if (usage) {
      // What the provider says it billed is the truth. If that may be only part of the
      // bill, the public price is the least it can be.
      const money = usage.exact ? usage.charged : Math.max(costOf(hold.list, usage), usage.charged ?? costOf(price, usage));
      hold.cost = money;
      question.spent += money;
      line.money += money;
      line.input += usage.input;
      line.output += usage.output;
      line.cached += usage.cached || 0;
      if (source === "estimate") line.estimated += 1;
      if (money > hold.money) question.overrun = Math.max(question.overrun, money - hold.money);
      if (asker.front) question.front = { price, next: usage.input + usage.output };
    } else {
      line.refused += 1;
    }
    this.tell("settle", { hold });
    const stopped = cut ? this.stop(question, hold, { midReply: true }) : null;
    this.wake();
    return stopped;
  }

  line(question, asker) {
    const key = lineKey(asker);
    let line = question.lines.get(key);
    if (!line) {
      line = { key, agent: asker.agent, network: asker.network, site: asker.site, partner: Boolean(asker.partner), front: Boolean(asker.front), calls: 0, active: 0, refused: 0, estimated: 0, input: 0, output: 0, cached: 0, money: 0, live: 0, stopped: false };
      question.lines.set(key, line);
    }
    return line;
  }

  // --- receipts ----------------------------------------------------------------------

  /** A plain record of one question. It holds names and numbers, never what was said. */
  receipt(question = this.current) {
    if (!question) return null;
    return {
      question: this.questions.indexOf(question) + 1,
      started: new Date(question.startedAt).toISOString(),
      limit: question.limit === Infinity ? null : question.limit,
      spent: question.spent,
      calls: question.calls,
      simulated: Boolean(question.simulated),
      stopped: question.stopped ? { who: question.stopped.who, site: question.stopped.site, partner: question.stopped.partner } : null,
      estimated: [...question.lines.values()].some((line) => line.estimated > 0),
      lines: [...question.lines.values()].filter((line) => line.calls || line.stopped).map(({ agent, network, site, partner, front, calls, input, output, cached, money, estimated, refused, stopped }) => ({ agent, network, site, partner, front, calls, input, output, cached, money, estimated, refused, stopped })),
    };
  }

  on(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  tell(kind, detail = {}) {
    for (const listener of this.listeners) {
      try { listener({ kind, ledger: this, question: this.current, ...detail }); } catch (error) { console.error("On Your Tab: a listener failed", error); }
    }
  }
}

export const lineKey = ({ site = "", network = "", agent = "" }) => JSON.stringify([site, network, agent]);

// A stand-in for the AI model, so that this site's assistant can be tried without a key.
//
// The agents, their instructions, the tools, the questions to the visitor and the meter
// are the real ones. Only the thinking is replaced: these rules read the request, pick a
// tool the agent really has, and put its real result into words. It understands the
// sample questions and close relatives of them, and says so when it does not.

import { createProvider } from "./world.js";

export const STAND_IN = "https://stand-in.example/v1"; // ".example" addresses never exist

const call = (name, args) => ({ name, arguments: JSON.stringify(args) });
const parse = (text) => { try { return JSON.parse(text); } catch { return null; } };
const clean = (text) => String(text || "").replace(/^[\s"“'’.,?!:]+|[\s"”'’.,?!:]+$/g, "");

/** A tool's result without the runtime's envelopes: the words, and the data if it is any. */
function open(content) {
  let text = String(content);
  let data = parse(text);
  if (data?.cruse) { text = String(data.text ?? ""); data = parse(text); }
  if (data?.requestId && data.status) return { text: data.status === "succeeded" ? text : `The visitor said no, or it did not run (${data.status}).`, data: data.status === "succeeded" ? data.result : null, status: data.status };
  return { text, data };
}

/** What has happened since the visitor, or the agent above, last asked something. */
function read(body) {
  const at = body.messages.findLastIndex((message) => message.role === "user");
  const raw = String(body.messages[at]?.content ?? "");
  const asked = parse(raw)?.request ?? raw.replace(/^request:\s*/i, "");
  const results = body.messages.slice(at + 1).filter((message) => message.role === "tool").map(({ name, content }) => ({ name, ...open(content) }));
  const tools = new Map((body.tools || []).map(({ function: tool }) => [tool.name, tool]));
  return { asked: String(asked), results, tools, last: results.at(-1) };
}

const failed = ({ text }) => /^(Error|Declined|Skipped|The visitor declined|User declined)/i.test(text) || /declined|not allowed/i.test(text.slice(0, 80));

/** The sites a request names: addresses first, then what stands after "to", "ask" or "between". */
export function namesIn(request) {
  const addresses = request.match(/https?:\/\/[^\s,"'<>)]+/g);
  if (addresses) return [...new Set(addresses.map(clean))];
  const part = /(?:compare|between|cheaper(?: to ask)?,?|question to|questions? (?:for|with)|asking|ask|does|price of|price for|check)\s+(?:one question to\s+)?(.+?)(?:\s+(?:cost|charge|would cost)\b.*)?[?.!]*$/i.exec(request)?.[1] || request;
  return part.split(/\s*,\s*|\s+(?:or|and|with|versus|vs\.?)\s+/i).map(clean).filter((name) => name.length > 1).slice(0, 5);
}

export const centsIn = (request) => {
  const found = /(\$)?\s*(\d+(?:\.\d+)?)\s*(¢|c\b|cents?|dollars?|usd)?/i.exec(request);
  if (!found) return null;
  return Number(found[2]) * (found[1] || /dollar|usd/i.test(found[3] || "") ? 100 : 1);
};

function guide({ asked, results, last, tools }) {
  if (!last) {
    if (/\b(pay|bill|top up|invoice|subscribe)\b/i.test(asked)) return { text: "No. I cannot pay a bill or see your account with an AI provider. I can tell you what a question to a site costs, set your limit here, and explain what your questions on this page have cost." };
    if (/\blimit\b/i.test(asked)) return { calls: [call("limit_desk", { request: asked })] };
    if (/receipt|last question|did .*cost|who spent|spent/i.test(asked)) return { calls: [call("receipt_desk", { request: asked })] };
    if (/\b(find|search|look for|which site|is there a site)\b/i.test(asked) && tools.has("rayo_rayo")) {
      const job = clean(asked.replace(/^.*?\b(?:find|search for|look for|is there)\b\s*(?:me\s+)?/i, "").replace(/,?\s*and (?:tell|say|show).*$/i, ""));
      return { calls: [call("rayo_rayo", { request: `Find ${job}`.slice(0, 138) })] };
    }
    if (/\b(cost|price|cheap|cheaper|expensive|dear|compare|charge)\b/i.test(asked)) return { calls: [call("price_desk", { request: asked })] };
    return { text: "This is a simulation, so I only follow simple requests. Try: what does one question to Rayo cost, which of two sites is cheaper to ask, set my limit to 2 cents, or what did my last question cost. With your own AI key, you can ask anything about prices." };
  }
  const partner = results.find(({ name }) => name === "rayo_rayo");
  if (partner && last === partner) {
    const limit = /Stopped at your limit of (\S+)/.exec(partner.text)?.[1];
    if (limit) return { text: `Rayo was stopped at your limit of ${limit} a question, so I have no list from it. You can raise the limit in the meter, or give me a site's address and I will price it.` };
    if (failed(partner)) return { text: `Rayo did not answer: ${partner.text.slice(0, 220)}\n\nNothing else was asked. You can still give me a site's address, and I will price it.` };
    const found = [...partner.text.matchAll(/https?:\/\/[^\s`"'<>),]+/g)].map(([address]) => clean(address)).slice(0, 3);
    if (!found.length) return { text: partner.text };
    return { calls: [call("price_desk", { request: `Price one question to each of these: ${[...new Set(found)].join(" , ")}` })] };
  }
  if (partner) return { text: `Rayo, another site, suggests:\n\n${partner.text.split("\n").filter(Boolean).slice(0, 3).join("\n")}\n\nWhat asking them would cost:\n${last.text}` };
  return { text: last.text };
}

function priceDesk({ asked, results, last }) {
  if (!last) {
    const names = namesIn(asked);
    if (/\b(cheapest|dearest|most expensive)\b/i.test(asked) && !/cheaper/i.test(asked)) return { calls: [call("website_search_price_list", { order: /cheapest/i.test(asked) ? "cheapest" : "dearest", count: 5 })] };
    if (/\bmodels?\b/i.test(asked) && names.length === 1) return { calls: [call("website_compare_models", { address: names[0] })] };
    if (names.length > 1) return { calls: [call("website_compare_sites", { addresses: names })] };
    return { calls: [call("website_check_price", { address: names[0] || asked.slice(0, 200) })] };
  }
  const checked = results.find(({ name }) => name === "website_check_price");
  if (last === checked && checked.data?.ok) return { calls: [call("website_show_price_check", { address: checked.data.address })] };
  if (checked) {
    const { data } = checked;
    if (!data?.ok) return { text: data?.reason || checked.text };
    return { text: `One question to ${data.site} costs about ${data.typical} (${data.typical_range}) on ${data.model}. The most the rules allow is about ${data.most}. ${data.why_most}\n\nThe sums are in the price check on this page. Site: ${data.address}` };
  }
  const { data } = last;
  if (!data?.ok) return { text: data?.reason || last.text };
  const rows = data.cheapest_first || data.sites || [];
  const lines = rows.map((row) => `- ${row.site || row.model}: about ${row.typical}, at most ${row.most}${row.address ? ` (${row.address})` : ""}`);
  const missing = (data.not_read || []).map(({ address, reason }) => `- ${address}: ${reason}`);
  const near = rows.length === 2 && Math.abs(amount(rows[0].typical) - amount(rows[1].typical)) < 0.4 * amount(rows[1].typical);
  return { text: [...lines, ...missing, near ? "The two are too close to call: each estimate is good to about plus or minus 40%." : ""].filter(Boolean).join("\n") };
}
const amount = (text) => Number(String(text).replace(/[^\d.]/g, "")) || 0;

function limitDesk({ asked, last }) {
  if (!last) {
    const cents = centsIn(asked);
    return cents !== null && /\b(set|change|make|lower|raise|to)\b/i.test(asked) ? { calls: [call("website_set_limit", { cents })] } : { calls: [call("website_get_limit", {})] };
  }
  const { data, status } = last;
  if (data?.ok) return { text: `Your limit is ${data.was ? "now " : ""}${data.limit_per_question} for each question.${data.was ? ` It was ${data.was}.` : ""}` };
  return { text: /cancel|declin/i.test(`${status} ${last.text}`) ? "You said no, so your limit stays as it was." : data?.reason || last.text };
}

function receiptDesk({ last }) {
  if (!last) return { calls: [call("website_get_receipt", {})] };
  const { data } = last;
  const bill = data?.last_question;
  if (!bill) return { text: data?.note || data?.reason || "There is no earlier question on this page yet." };
  const lines = bill.who.map((line) => `- ${line.agent.replaceAll("_", " ")}, ${line.site}: ${line.cost} for ${line.calls} ${line.calls === 1 ? "call" : "calls"}${line.stopped ? ", stopped at the limit" : ""}`);
  return { text: `Your last question cost ${bill.total}, with a limit of ${bill.limit}.\n${lines.join("\n")}${bill.simulated ? "\nThat was a simulation, so no money was spent." : ""}` };
}

/**
 * An agent of another site. The stand-in cannot think for it, but it can use the search
 * that site shares, and pass on what comes back.
 */
function visitorsAgent({ asked, last, tools }) {
  if (last) {
    if (failed(last)) return { text: last.text.slice(0, 300) };
    const rows = firstList(last.data).filter((row) => addressOf(row)).slice(0, 3);
    if (!rows.length) return { text: "I found nothing that fits." };
    return { text: rows.map((row, i) => `${i + 1}. ${row.name || row.title || "A site"}: ${addressOf(row)}`).join("\n") };
  }
  for (const [name, tool] of tools) {
    const fields = tool.parameters?.properties || {};
    const field = ["query", "q", "text", "request", "search"].find((key) => fields[key]?.type === "string");
    if (/search/i.test(name) && field) return { calls: [call(name, { [field]: clean(asked.replace(/^find\s+(?:a|an|some)?\s*(?:site|network)s?\s*(?:that|which|to|for)?\s*(?:can\s+)?/i, "")).slice(0, 120) })] };
  }
  return { text: "This is a simulation, and this agent needs a real AI model to answer." };
}
const addressOf = (row) => [row?.networkUrl, row?.network_url, row?.url, row?.address, row?.page].find((value) => /^https:\/\//.test(value || ""));
function firstList(data, depth = 0) {
  if (Array.isArray(data) && data.some((item) => item && typeof item === "object")) return data;
  if (!data || typeof data !== "object" || depth > 4) return [];
  for (const value of Object.values(data)) { const found = firstList(value, depth + 1); if (found.length) return found; }
  return [];
}

const ROLES = [["You are the guide on On Your Tab", guide], ["You work out prices for the On Your Tab", priceDesk], ["You look after the visitor's limit", limitDesk], ["You explain receipts", receiptDesk]];

export function standInReply(body) {
  const told = String(body.messages[0]?.content || "");
  const [, role] = ROLES.find(([start]) => told.startsWith(start)) || [null, visitorsAgent];
  return role(read(body));
}

/** Answers for STAND_IN, in the shape of a real provider. */
export const standInProvider = (options) => createProvider({ ...options, reply: standInReply });

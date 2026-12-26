// Prices one question to every site on the official list, from the files each one publishes.
//
//   node tools/survey.mjs <agentic_websites.md> [--limit 5]
//
// It reads two public JSON files a site, one request a second, with a generic client name.
// It keeps the numbers it works out, a fingerprint of the file and the date. It does not
// keep anyone's prompts. Nothing it reads is run or followed as an instruction.

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { LIST_URL, readPriceList, findPrice } from "../site/lib/prices.js";
import { CENT } from "../site/lib/money.js";
import { readSite, ReadError } from "../site/lib/reader.js";
import { describeSite, priceQuestion, ASSUME } from "../site/lib/pricecheck.js";

const OUT = new URL("../site/prices/", import.meta.url);
const CLIENT = "Mozilla/5.0 (compatible; agentic-site-reader/0.1)";
const COMMON = "qwen/qwen3.8-flash"; // the official template's default model, so sites can be compared like for like
const EVERY = 1000;

let last = 0;
async function politely(url, init = {}) {
  const wait = last + EVERY - Date.now();
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  last = Date.now();
  return fetch(url, { ...init, headers: { "User-Agent": CLIENT, Accept: "application/json" } });
}

/** The rows of the official list. Its columns are URL, Name, Description, DevPost Team, Agent URL. */
export function readList(markdown) {
  const rows = [];
  for (const line of markdown.split("\n")) {
    if (!line.startsWith("|") || /^\|\s*(:?-|URL\s*\|)/.test(line)) continue;
    const cells = line.split("|").slice(1, -1).map((cell) => cell.trim());
    if (!/^https?:\/\//.test(cells[0] || "") || !cells[1]) continue;
    rows.push({ name: cells[1], page: cells[0], agent: /\((https?:[^)]+)\)/.exec(cells[4] || "")?.[1] || null });
  }
  return rows;
}

const cents = (pico) => Number((pico / CENT).toFixed(4));
const answer = ({ calls, input, output, low, middle, high }) => ({ calls, input, output, cents: [cents(low), cents(middle), cents(high)] });

async function main() {
  const [file, ...flags] = process.argv.slice(2);
  const some = flags.includes("--limit") ? Number(flags[flags.indexOf("--limit") + 1]) : Infinity;
  const rows = readList(readFileSync(file, "utf8"));
  const today = new Date().toISOString().slice(0, 10);

  const text = await (await politely(LIST_URL)).text();
  const table = readPriceList(JSON.parse(text));
  const models = Object.fromEntries(Object.entries(table).filter(([id]) => !/:(batch|flex)$/.test(id)));
  writeFileSync(new URL("models.json", OUT), `${JSON.stringify({ about: "Model prices in picodollars (1e-12 US dollars) per token, from OpenRouter's public list.", source: LIST_URL, date: today, sha256: createHash("sha256").update(text).digest("hex"), models })}\n`);
  console.log(`${Object.keys(models).length} model prices saved`);

  const sites = [];
  for (const row of rows.slice(0, some)) {
    const entry = { name: row.name, page: row.page, agent: row.agent, read: today };
    try {
      if (!row.agent) throw new ReadError("missing", "The list gives no agent address.");
      const address = new URL(row.agent);
      const segment = address.pathname.split("/").pop();
      const places = segment && !segment.includes(".") ? [{ base: new URL("./", address).href, name: decodeURIComponent(segment) }, { base: `${address.href}/` }] : undefined;
      const site = await readSite(row.agent, { fetch: politely, places });
      const shape = describeSite(site);
      const common = priceQuestion(shape, table[COMMON]);
      const own = findPrice(table, shape.model, site.manifest?.llm_router?.byok_router || site.manifest?.llm_router?.base_url || "");
      const priced = own && priceQuestion(shape, own.price);
      Object.assign(entry, {
        ok: true, agents: 1 + shape.helpers.length, partners: shape.partners.length, servers: shape.servers, steps: shape.front.steps, tokensPerStep: shape.front.perStep,
        sha256: createHash("sha256").update(site.files[site.networkUrl]).digest("hex"),
        common: { least: answer(common.least), typical: answer(common.typical), most: answer(common.most) },
        own: { model: shape.model || null, matched: own?.id || null, ...(priced ? { least: answer(priced.least), typical: answer(priced.typical), most: answer(priced.most) } : {}) },
      });
    } catch (error) {
      if (!(error instanceof ReadError)) console.error(row.name, error);
      Object.assign(entry, { ok: false, why: error instanceof ReadError ? error.code : "error" });
    }
    sites.push(entry);
    console.log(`${sites.length}/${Math.min(rows.length, some)} ${entry.ok ? `${entry.common.typical.cents[1]}¢` : entry.why} ${row.name}`);
  }

  const good = sites.filter((site) => site.ok);
  writeFileSync(new URL("sites.json", OUT), `${JSON.stringify({
    about: "The estimated price of one question to each site on the official list, worked out from the files it publishes. Not measured spending.",
    date: today, list: "https://github.com/cognizant-ai-labs/agentic-web/blob/main/docs/agentic_websites.md",
    common_model: COMMON, listed: rows.length, read: good.length, assumptions: ASSUME,
    units: "US cents. Each price is [low, middle, high]. `common` uses the same model for every site. `own` uses the model the site names.",
    sites,
  }, null, 1)}\n`);

  const quote = (value) => (/[",\n]/.test(String(value ?? "")) ? `"${String(value).replace(/"/g, '""')}"` : String(value ?? ""));
  // A spreadsheet runs a cell that starts with one of these as a formula, so it gets a quote mark.
  const safe = (value) => quote(typeof value === "string" && /^[=+\-@\t\r]/.test(value) ? `'${value}` : value);
  const columns = ["name", "page", "read_on", "status", "agents", "partners", "max_steps", "tokens_per_step", "least_cents", "typical_cents", "typical_low", "typical_high", "most_cents", "typical_calls", "most_calls", "own_model", "own_typical_cents", "network_sha256"];
  const lines = sites.map((site) => (site.ok
    ? [site.name, site.page, site.read, "read", site.agents, site.partners, site.steps, site.tokensPerStep, site.common.least.cents[1], site.common.typical.cents[1], site.common.typical.cents[0], site.common.typical.cents[2], site.common.most.cents[1], site.common.typical.calls, site.common.most.calls, site.own.model, site.own.typical?.cents[1] ?? "", site.sha256]
    : [site.name, site.page, site.read, site.why, ...Array(14).fill("")]).map(safe).join(","));
  writeFileSync(new URL("sites.csv", OUT), `${[columns.join(","), ...lines].join("\n")}\n`);
  console.log(`${good.length} of ${sites.length} read`);
}

if (import.meta.url === `file://${process.argv[1]}`) await main();

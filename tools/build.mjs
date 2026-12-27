// Builds what is generated on this site:
//
//   node tools/build.mjs                        everything, for the address in site.config.json
//   node tools/build.mjs --address https://…/   the same, for another address
//   node tools/build.mjs --check                fail if a generated file is out of date
//
// Nothing is downloaded and nothing is minified. The meter is one readable file.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { record } from "./record.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SITE = resolve(ROOT, "site");
const read = (path) => readFileSync(resolve(SITE, path), "utf8");

// Prices that travel with the meter, for when the live list cannot be reached: the
// models the official runtime offers, and those the listed sites use most.
const COMMON = [
  "qwen/qwen3.8-flash", "anthropic/claude-haiku-5.5", "anthropic/claude-sonnet-4.6", "anthropic/claude-sonnet-5.6", "anthropic/claude-opus-5.6", "anthropic/claude-fable-5.2",
  "openai/gpt-5.5", "openai/gpt-4o-mini", "openai/gpt-4.1-mini", "openai/gpt-4.1-nano", "openai/gpt-oss-120b", "openai/gpt-oss-20b", "openai/gpt-6-luna",
  "google/gemini-3.8-flash", "google/gemma-4-31b-it:free", "deepseek/deepseek-v4-flash", "deepseek/deepseek-chat", "nvidia/nemotron-3.5-super-vl:free",
];

/** The small price copy, as a module. */
export function snapshot() {
  const { date, models } = JSON.parse(read("prices/models.json"));
  const kept = Object.fromEntries(COMMON.filter((id) => models[id]).map((id) => [id, models[id]]));
  return `// Made by tools/build.mjs from site/prices/models.json, which comes from models.dev\n// (MIT licence). Picodollars per token.\nexport const SNAPSHOT = ${JSON.stringify({ date, models: kept }, null, 1)};\n`;
}

/**
 * Join modules into one script, each in its own scope and in the order they need each
 * other. It knows only the import and export forms this project uses, and stops at others.
 */
export function bundle(entry, { load = read, banner = "" } = {}) {
  const done = new Map(); // path -> name of its scope
  const parts = [];
  const visit = (path, from) => {
    if (done.has(path)) {
      if (!done.get(path)) throw new Error(`${from} and ${path} need each other`);
      return done.get(path);
    }
    done.set(path, null);
    let code = load(path);
    const names = [];
    code = code.replace(/^import\s+\{([^}]+)\}\s+from\s+"([^"]+)";\n/gm, (_, list, target) => {
      const scope = visit(relative(SITE, resolve(SITE, dirname(path), target)), path);
      const wanted = list.split(",").map((name) => name.trim()).filter(Boolean).map((name) => name.replace(/\s+as\s+/, ": "));
      return `const { ${wanted.join(", ")} } = ${scope};\n`;
    });
    code = code.replace(/^export\s+(const|let|function|async function|class)\s+([A-Za-z_$][\w$]*)/gm, (_, kind, name) => { names.push(name); return `${kind} ${name}`; });
    const left = /^(import|export)\b.*/m.exec(code);
    if (left) throw new Error(`${path}: this bundler does not know "${left[0]}"`);
    const scope = path.replace(/^.*\/|\.js$/g, "").replace(/\W/g, "_");
    if ([...done.values()].includes(scope)) throw new Error(`two modules are called ${scope}`);
    done.set(path, scope);
    parts.push(`// ----- ${path} -----\nconst ${scope} = (() => {\n${code.trimEnd()}\nreturn { ${names.join(", ")} };\n})();\n`);
    return scope;
  };
  visit(entry, "");
  return `${banner}(() => {\n"use strict";\n${parts.join("\n")}})();\n`;
}

export function meterFile(load = read) {
  return bundle("meter/src/main.js", {
    load,
    banner: "/*! On Your Tab: a money meter for agentic websites. MIT licence, (c) 2026 Avaan Honawar.\n * Made from site/meter/src by tools/build.mjs. Change those files, not this one.\n * Its saved prices are from models.dev, MIT licence, (c) 2025 models.dev. */\n",
  });
}

/** The price list the page loads: what each site's price depends on, and nothing else. */
export function priceIndex() {
  const { date, listed, read: count, common_model, sites } = JSON.parse(read("prices/sites.json"));
  const rows = sites.filter((site) => site.ok).map(({ name, page, agent, partners, model, shape }) => JSON.stringify({ name, page, agent, partners, model, shape }));
  return `{"date":"${date}","listed":${listed},"read":${count},"common_model":"${common_model}","sites":[\n${rows.join(",\n")}\n]}\n`;
}

/** The page's own address, in the three tags that must hold a full one. */
export function withAddress(html, address) {
  const { href } = new URL(address);
  if (!href.endsWith("/")) throw new Error("The address must end with a slash.");
  return html
    .replace(/(<link rel="canonical" href=")[^"]*/, `$1${href}`)
    .replace(/(<meta property="og:url" content=")[^"]*/, `$1${href}`)
    .replace(/(<meta property="og:image" content=")[^"]*/, `$1${href}og.png`);
}

export async function outputs(address = JSON.parse(readFileSync(resolve(ROOT, "site.config.json"), "utf8")).address) {
  const files = new Map([["meter/src/snapshot.js", snapshot()]]);
  files.set("meter/on-your-tab.js", meterFile((path) => files.get(path) ?? read(path)));
  files.set("prices/index.json", priceIndex());
  files.set("demo/run.json", `${JSON.stringify(await record())}\n`);
  files.set("index.html", withAddress(read("index.html"), address));
  return files;
}

/**
 * The agent network is built by the official tool, which is not part of this project. Get
 * it from https://github.com/cognizant-ai-labs/agentic-web and give its folder in
 * AGENTIC_WEB. Without it, the network files stay as they are.
 */
function buildNetwork(check) {
  const official = resolve(process.env.AGENTIC_WEB || resolve(ROOT, "../_reference/agentic-web"), "skills/agentify-website/scripts/build_network.mjs");
  if (!existsSync(official)) return console.log("The official build tool was not found, so the network files were left as they are.");
  const { status, stdout, stderr } = spawnSync(process.execPath, [official, resolve(SITE, "on_your_tab.hocon"), "--manifest", resolve(SITE, "agent-manifest.json"), ...(check ? ["--check"] : [])], { encoding: "utf8" });
  const notes = `${stdout}${stderr}`.split("\n").filter((line) => /^(WARNING|ERROR|FAIL|OK)/.test(line));
  console.log(["Agent network:", ...notes].join("\n  "));
  if (status !== 0) process.exit(status || 1);
}

async function main() {
  const check = process.argv.includes("--check");
  const at = process.argv.indexOf("--address");
  if (at > 0) writeFileSync(resolve(ROOT, "site.config.json"), `${JSON.stringify({ address: new URL(process.argv[at + 1]).href }, null, 2)}\n`);
  let stale = 0;
  for (const [path, text] of await outputs()) {
    const same = existsSync(resolve(SITE, path)) && read(path) === text;
    if (check && !same) { console.error(`out of date: site/${path}`); stale += 1; }
    if (!check && !same) { writeFileSync(resolve(SITE, path), text); console.log(`wrote site/${path} (${Math.round(text.length / 102.4) / 10} KB)`); }
  }
  buildNetwork(check);
  if (stale) process.exit(1);
  console.log(check ? "Everything is up to date." : "Done.");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();

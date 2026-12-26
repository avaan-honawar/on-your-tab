// Reads an agentic site's published files, and nothing else.
//
// Everything that comes back is treated as text to be measured. Nothing in it is run,
// followed as an instruction or put on the page as HTML. Files can be missing, enormous,
// malformed or written to cause trouble, so every step has a limit.

import { parseHocon } from "../runtime/hocon.js";
import { AgentNetwork } from "../runtime/kernel.js";

export const LIMITS = {
  bytes: 1_500_000, // per file
  milliseconds: 12_000, // per file
  agents: 400,
  expanded: 6_000_000, // characters, once shared text is filled in
  depth: 60,
  parts: 200_000,
};

/** Why a site could not be read, in words for a person. `code` is for programs. */
export class ReadError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "ReadError";
    this.code = code;
  }
}

/**
 * Work out where a site's files should be from whatever a person pasted: the page, the
 * manifest, the network file, or the address other sites use to call it.
 */
export function placesToLook(address) {
  let text = String(address ?? "").trim();
  if (!text || text.length > 2000) throw new ReadError("address", "Paste the address of an agentic site.");
  if (!/^[a-z][a-z\d+.-]*:/i.test(text) || /^[\w.-]+:\d+(\/|$)/.test(text)) text = `https://${text}`;
  let url;
  try { url = new URL(text); } catch { throw new ReadError("address", "That does not look like a web address."); }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new ReadError("address", "Only web addresses that start with https:// can be read.");
  if (url.username || url.password) throw new ReadError("address", "That address has a name or password in it. Take it out first.");
  if (!url.hostname.includes(".") && !["localhost", "[::1]"].includes(url.hostname)) throw new ReadError("address", "That does not look like a web address.");
  url.hash = "";
  url.search = "";
  const last = url.pathname.split("/").pop();
  const folder = new URL("./", url).href;
  if (!last) return [{ base: folder }];
  if (/^agent-manifest\.json$/i.test(last)) return [{ base: folder }];
  if (/\.(network\.json|hocon)$/i.test(last)) return [{ base: folder, file: url.href, name: decode(last.replace(/\.(network\.json|hocon)$/i, "")) }];
  if (/\.[a-z\d]{2,5}$/i.test(last)) return [{ base: folder }];
  // "https://site.example/tours" can be a folder, or the name of a network in one.
  return [{ base: `${url.href}/` }, { base: folder, name: decode(last) }];
}

function decode(segment) {
  try { return decodeURIComponent(segment); } catch { return segment; }
}

/** Fetch one public file as text, within the size and time limits. Sends no cookies. */
export async function readText(url, { fetch: fetcher = globalThis.fetch, limits = LIMITS, signal } = {}) {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(new ReadError("slow", "The site took too long to answer.")), limits.milliseconds);
  const cancel = () => stop.abort(signal.reason);
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    let response;
    try {
      response = await fetcher(url, { credentials: "omit", referrerPolicy: "no-referrer", signal: stop.signal });
    } catch (error) {
      if (stop.signal.aborted) throw stop.signal.reason;
      throw new ReadError("unreachable", "The file could not be read. The site may be offline, or may not let other pages read it.");
    }
    if (!response.ok) throw new ReadError(response.status === 404 ? "missing" : "refused", `The site answered with error ${response.status}.`);
    if (Number(response.headers.get("content-length")) > limits.bytes) throw tooBig(limits);
    const reader = response.body?.getReader();
    if (!reader) return await response.text();
    const decoder = new TextDecoder();
    let text = "";
    let size = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (stop.signal.aborted) throw stop.signal.reason;
      if (done) break;
      size += value.byteLength;
      if (size > limits.bytes) {
        reader.cancel().catch(() => {});
        throw tooBig(limits);
      }
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } catch (error) {
    throw error instanceof ReadError || signal?.aborted ? error : new ReadError("unreachable", "The file stopped arriving before it was complete.");
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}

const tooBig = (limits) => new ReadError("big", `The file is larger than ${Math.round(limits.bytes / 1000)} KB, so it was not read.`);

/** Check the shape of parsed data without recursion, so deep nesting cannot crash the page. */
export function checkShape(root, limits = LIMITS) {
  const queue = [[root, 0]];
  let parts = 0;
  while (queue.length) {
    const [value, depth] = queue.pop();
    if (value === null || typeof value !== "object") continue;
    if (depth > limits.depth) throw new ReadError("odd", "The file is nested too deeply to be a network file.");
    for (const child of Object.values(value)) {
      if (++parts > limits.parts) throw new ReadError("odd", "The file has too many parts to be a network file.");
      if (child !== null && typeof child === "object") queue.push([child, depth + 1]);
    }
  }
}

/**
 * Shared text is filled in wherever a network writes {its_name}. A small file could ask
 * for a long text a million times, so add up the result before building it.
 */
export function checkExpansion(config, limits = LIMITS) {
  const shared = config?.commondefs?.replacement_strings;
  const sizes = new Map(Object.entries(shared && typeof shared === "object" ? shared : {}).map(([key, value]) => [key, String(value).length]));
  const queue = [config];
  let total = 0;
  while (queue.length) {
    const value = queue.pop();
    if (typeof value === "string") {
      total += value.length;
      if (sizes.size) for (const [, key] of value.matchAll(/\{([A-Za-z0-9_]+)\}/g)) total += sizes.get(key) || 0;
      if (total > limits.expanded) throw new ReadError("odd", "The file expands to far more text than a network needs, so it was not used.");
    } else if (value !== null && typeof value === "object") for (const child of Object.values(value)) queue.push(child);
  }
}

/** Turn a network file's text into the official runtime's network object, or say why not. */
export function parseNetwork(text, name = "network", limits = LIMITS) {
  let config;
  try { config = parseHocon(text); } catch { throw new ReadError("malformed", "The network file could not be understood."); }
  if (!config || typeof config !== "object" || Array.isArray(config) || !Array.isArray(config.tools) || !config.tools.length) {
    throw new ReadError("malformed", "The file is not an agent network: it lists no agents.");
  }
  if (config.tools.length > limits.agents) throw new ReadError("odd", `The network lists more than ${limits.agents} agents, so it was not used.`);
  checkShape(config, limits);
  checkExpansion(config, limits);
  try {
    const network = new AgentNetwork(config, name);
    if (!network.getAgentSpec(network.findFrontMan())) throw new Error("no front agent");
    return network;
  } catch { throw new ReadError("malformed", "The network has no front agent that could answer a question."); }
}

function parseManifest(text) {
  let manifest;
  try { manifest = JSON.parse(text); } catch { return null; } // often a site's own "not found" page
  if (!manifest || typeof manifest !== "object" || !Array.isArray(manifest.networks)) return null;
  return manifest;
}

const isWeb = (href) => /^https?:\/\//i.test(href);

/**
 * Read one agentic site: its manifest, then the network that answers visitors.
 *
 * Returns { address, base, name, brand, manifest, network, files }. `files` holds the text
 * of what was read, so a caller can measure or fingerprint it.
 */
export async function readSite(address, options = {}) {
  let firstProblem = null;
  for (const place of options.places || placesToLook(address)) {
    const files = {};
    let manifest = null;
    const manifestUrl = `${place.base}agent-manifest.json`;
    try {
      files[manifestUrl] = await readText(manifestUrl, options);
      manifest = parseManifest(files[manifestUrl]);
      if (!manifest) throw new ReadError("malformed", "The site's agent-manifest.json is not a manifest.");
    } catch (error) {
      if (!(error instanceof ReadError)) throw error;
      firstProblem ??= error;
      if (!place.file) continue;
    }
    const entries = (manifest?.networks || []).filter((entry) => entry && typeof entry === "object" && typeof entry.hocon === "string");
    const entry = entries.find((item) => item.name === place.name) || (place.file || !place.name ? entries[0] : null);
    if (!entry && !place.file) {
      firstProblem = new ReadError("missing", place.name && entries.length ? `The site has no network called “${place.name}”.` : "The site's manifest lists no network.");
      continue;
    }
    let networkUrl = place.file;
    if (!networkUrl) {
      // The official runtime reads "./x", "/x" and "x" the same way: inside the site's folder.
      networkUrl = isWeb(entry.hocon) ? entry.hocon : new URL(entry.hocon.replace(/^\/+/, ""), place.base).href;
      if (!isWeb(networkUrl)) throw new ReadError("malformed", "The manifest points to something that is not a web address.");
    }
    files[networkUrl] = await readText(networkUrl, options);
    const name = String(entry?.name || place.name || "network").slice(0, 120);
    const network = parseNetwork(files[networkUrl], name, options.limits);
    return {
      address: String(address).trim(), base: place.base, name, networkUrl, manifest, network, files,
      brand: String(manifest?.brand || name).slice(0, 80),
    };
  }
  if (firstProblem?.code === "missing") throw new ReadError("missing", "No agent-manifest.json was found there, so this does not look like an agentic site.");
  throw firstProblem;
}

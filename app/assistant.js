// The site's own assistant: the official runtime and its own chat, mounted in this page.
//
// Based on the official template's site.js (Apache-2.0, Cognizant AI Lab). Two things are
// added. The card that asks before another site is contacted shows what that would cost,
// from our price list. And without a key, a labelled simulation can stand in for the
// model, so that the agents, the tools and the questions to the visitor can still be seen.

import { boot } from "../runtime/index.js";
import { LlmClient } from "../runtime/llm.js";
import { CENT, formatEstimate, formatLimit } from "../lib/money.js";
import { priceQuestion, unpackShape } from "../lib/pricecheck.js";
import { STAND_IN, standInProvider } from "../demo/stand-in.js";
import { BASE, page } from "./page.js";
import { calm } from "./stage.js";
import { startTower } from "./tower.js";

const GREETING = "Ask me what a question to an agentic site would cost. I can also compare sites and models, change your limit and explain your last receipt.";

// One of our actions cannot be undone: money spent under a new limit is gone.
const DIALOGS = {
  set_limit: {
    title: "Change your limit?",
    sentence: "Agents may spend up to this much of your AI credit on each question you ask on this page.",
    confirm: "Change the limit",
    decline: "Keep it as it is",
    details({ cents }) {
      const now = window.onYourTab?.getLimit();
      if (now === undefined) return { refusal: "The meter is not running on this page." };
      return { "New limit": `${formatLimit(cents * CENT)} a question`, "Limit now": now === null ? "None" : `${formatLimit(now * CENT)} a question` };
    },
  },
};

const $ = (id) => document.getElementById(id);
const el = (tag, text = "", attributes = {}) => { const node = document.createElement(tag); node.textContent = text; for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value); return node; };

export async function startAssistant() {
  const status = $("assistant-status");
  const frame = $("agent-app");
  const { engine } = await boot(frame, { originUrl: BASE, sandboxWorkerUrl: `${BASE}runtime/sandbox-worker.js` }).catch((error) => {
    status.textContent = "The assistant could not load. The rest of the page works without it.";
    throw error;
  });
  const published = { llm: engine.top.llm, router: engine.userRouter, mock: engine.mockLLM };
  const lacksKey = () => !engine.mockLLM && !engine.publisherFundedLLM && (!engine.byokKey || engine.byokKey === "demo");
  const simulating = () => engine.top.llm.baseUrl === STAND_IN;

  // --- the simulation -----------------------------------------------------------------
  function simulate(on) {
    if (on === simulating()) return;
    if (on) window.onYourTab.standIn(`${STAND_IN}/`, standInProvider({ pace: () => (calm() ? 0 : 14), wait: calm() ? 0 : 260 }));
    engine.top.llm = on ? new LlmClient({ baseUrl: STAND_IN, apiKey: "", trace: engine.trace, mock: true }) : published.llm;
    engine.userRouter = on ? { baseUrl: STAND_IN, mock: true, publisherFunded: false } : published.router;
    engine.mockLLM = on || published.mock;
    describe();
  }

  function describe() {
    const on = simulating();
    frame.dataset.simulation = String(on);
    // The runtime's own first message explains how to get a key. The settings under the
    // chat say the same, so the first message can say what the assistant is for.
    const first = document.querySelector("#ns-msgs .ns-msg.bot");
    if (first) first.textContent = GREETING;
    const badge = frame.querySelector(".ns-llmbadge");
    if (badge && (on || badge.dataset.simulated)) {
      if (on) { badge.dataset.simulated ||= `${badge.className}|${badge.textContent}`; badge.className = "ns-llmbadge mock"; badge.textContent = "⚠ Simulation, no AI model"; }
      else { [badge.className, badge.textContent] = badge.dataset.simulated.split("|"); delete badge.dataset.simulated; }
    }
    status.replaceChildren(...(on
      ? [el("strong", "Simulation."), " The agents, their tools and the questions to you are real. A stand-in replaces the AI model, so nothing is spent."]
      : [lacksKey() ? "Add your own AI key below, or try a sample to see a simulation." : "Connected. Questions are paid for with your own key, up to your limit."]));
    const [words, button] = [$("assistant-sim").querySelector("p"), $("assistant-sim").querySelector("button")];
    words.textContent = on ? "You are using the simulation." : "No key? See the real agents and tools with a stand-in for the AI model.";
    button.textContent = on ? "Leave the simulation" : "Use the simulation";
    $("assistant-sim").hidden = !on && !lacksKey();
  }
  $("assistant-sim").querySelector("button").addEventListener("click", () => simulate(!simulating()));
  // Saving a key means the visitor wants the real thing.
  $("ns-apply")?.addEventListener("click", () => { if ($("ns-key")?.value.trim()) simulate(false); }, { capture: true });

  // --- the sample questions -----------------------------------------------------------
  const samples = engine.top.manifest.networks[0].sample_queries || [];
  for (const text of samples) {
    const button = el("button", text, { type: "button" });
    button.addEventListener("click", () => {
      if (document.querySelector(".ns-inputbar")?.dataset.turnActive === "true") return;
      if (lacksKey()) simulate(true);
      const input = $("ns-input");
      input.value = text;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      $("ns-send").click();
      if (matchMedia("(max-width: 860px)").matches) frame.scrollIntoView({ block: "start" });
    });
    $("assistant-samples").append(button);
  }

  // --- before another site is contacted -----------------------------------------------
  const officialConsent = engine.onConsent;
  engine.onConsent = async (info) => {
    const about = await Promise.race([priceOfPartner(info.peerOrigin), new Promise((resolve) => setTimeout(resolve, 1500, null))]).catch(() => null);
    const est = about ? { ...info.est, totalTokens: about.input + about.output, costText: `${formatEstimate(about.middle)}${simulating() ? " with a real key" : ""}` } : info.est;
    const answer = officialConsent({ ...info, est });
    focusConsentCard();
    const decision = await answer;
    keepFocusInChat();
    return decision;
  };

  /** A typical question to a listed site, on the visitor's model. Reads only our own list. */
  async function priceOfPartner(host) {
    const { sites } = await page.desk.list();
    const model = await page.desk.modelPrice(engine.modelOverride || engine.top.network.config.llm_config?.model_name);
    if (model.ok === false) return null;
    const here = sites.filter(({ agent }) => { try { return new URL(agent).host === host; } catch { return false; } });
    const prices = here.map((site) => priceQuestion(unpackShape(site.shape, site.partners), model.price).typical);
    return prices.sort((a, b) => b.middle - a.middle)[0] || null; // the dearest, when a host has several
  }

  // --- before something that cannot be undone -----------------------------------------
  const officialReview = engine.onActionConfirm;
  engine.onActionConfirm = async (items) => {
    const ours = ({ origin, action }) => origin === location.origin && Object.hasOwn(DIALOGS, action);
    // A form that bundles such an action with others would hide its details. So nothing runs.
    if (items.length > 1 && items.some(ours)) throw new Error("Nothing ran. Changing the limit needs its own confirmation, so ask for that on its own.");
    let confirmed;
    if (items.length === 1 && ours(items[0])) {
      const { details, ...words } = DIALOGS[items[0].action];
      const rows = details(items[0].arguments);
      if (rows.refusal) throw new Error(rows.refusal);
      confirmed = await review(words, rows, items[0]);
    } else confirmed = await officialReview(items);
    keepFocusInChat();
    return confirmed;
  };

  describe();
  if (window.onYourTab) startTower(window.onYourTab);
  return engine;
}

/** The question before the limit changes. Resolves to true only for the confirm button. */
function review({ title, sentence, confirm, decline }, rows, item) {
  return new Promise((resolve) => {
    const dialog = el("dialog", "", { class: "review", "aria-labelledby": "review-title" });
    // Focus starts on the heading, so a stray Enter confirms nothing.
    const heading = el("h2", title, { id: "review-title", tabindex: "-1", autofocus: "" });
    const list = el("dl");
    for (const [label, value] of Object.entries(rows)) { const row = el("div"); row.append(el("dt", label), el("dd", value)); list.append(row); }
    const exact = el("details");
    exact.append(el("summary", "Technical details"), el("pre", `${item.action} on ${item.origin} (${item.effect})\n${JSON.stringify(item.arguments, null, 2)}`));
    const buttons = el("div", "", { class: "review-buttons" });
    const [yes, no] = [el("button", confirm, { class: "button", type: "button" }), el("button", decline, { class: "button quiet", type: "button" })];
    yes.addEventListener("click", () => dialog.close("confirm"));
    no.addEventListener("click", () => dialog.close("decline"));
    dialog.addEventListener("close", () => { dialog.remove(); resolve(dialog.returnValue === "confirm"); });
    buttons.append(yes, no);
    dialog.append(heading, el("p", sentence), list, exact, buttons);
    document.body.append(dialog);
    dialog.showModal();
  });
}

/** Name the newest consent card for screen readers, and move focus to it from the chat. */
function focusConsentCard() {
  const card = [...document.querySelectorAll("#ns-msgs .ns-consent")].at(-1);
  const title = card?.querySelector(".ns-consent-title");
  if (!title) return;
  card.setAttribute("role", "group");
  card.setAttribute("aria-label", title.textContent);
  const active = document.activeElement;
  if (active && active !== document.body && !active.closest("#assistant")) return;
  title.tabIndex = -1;
  title.focus({ preventScroll: true });
}

function keepFocusInChat() {
  if (!document.activeElement || document.activeElement === document.body) $("ns-input")?.focus({ preventScroll: true });
}

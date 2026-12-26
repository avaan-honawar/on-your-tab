// The price of one question, worked out from a site's published files.
//
// The files say who the agents are, what each one is told, and which tools it has. All of
// that is sent to the model again on every step, so it can be weighed. What cannot be
// known in advance is how many steps a question takes. So there are three answers: the
// least, a typical job, and the most the official runtime's own limits allow.

import { estimateTokens, LOW, HIGH } from "./tokens.js";
import { costOf, mostPerOutputToken } from "./prices.js";

/**
 * Every assumption in one place, with where it comes from.
 * "Measured" means measured on the official runtime, in tests/runtime-sizes.test.mjs.
 */
export const ASSUME = {
  question: 40, // a visitor's question, about 30 words
  runtimeNote: 420, // measured: guidance the runtime adds to each agent when CRUSE is on
  websiteTool: 200, // measured: average of the 14 actions in the three official example sites
  partnerTool: 75, // measured: how the runtime describes a partner site to the model
  widgetTool: 180, // measured: the runtime's own render_cruse tool
  mcpServer: 1200, // eight tools of 150 tokens. A server's list is not in the site's files
  message: 4, // marks around each message
  toolCall: 60, // what a model writes to use a tool
  answer: 200, // a normal reply, about 150 words
  shortAnswer: 60,
  thinking: 250, // extra tokens per step for models that think before they answer
  result: 400, // what a tool gives back, about 1,600 characters
  // For the most expensive case:
  bigResult: 2000,
  bigThinking: 1000,
  // The official runtime's limits for one question (runtime/engine.js and runner.js):
  agentRuns: 24,
  defaultSteps: 12,
  seconds: 90,
  atOnce: 4,
  secondsPerStep: 2, // quick. The official example's measured turns took about 3 to 4
};

const textTokens = (value) => (typeof value === "string" ? estimateTokens(value).middle : 0);

/**
 * Weigh one agent: everything sent to the model each time it takes a step.
 */
function weighAgent(network, name, { manifest, cruse, namesActions }) {
  const spec = network.getAgentSpec(name);
  const tools = { website: 0, helpers: [], partners: [], servers: 0, other: 0 };
  let toolTokens = 0;
  for (const ref of Array.isArray(spec.tools) ? spec.tools : []) {
    const { kind, spec: target } = network.classifyTool(ref);
    if (kind === "agent") {
      tools.helpers.push(ref);
      toolTokens += textTokens(JSON.stringify(target.function || {})) + 12;
    } else if (kind === "toolbox" || kind === "coded") {
      const isAction = kind === "toolbox" && String(target.toolbox).startsWith("website_");
      if (isAction) tools.website += 1;
      else tools.other += 1;
      toolTokens += isAction ? ASSUME.websiteTool : textTokens(JSON.stringify(target.function || {})) + 12;
    } else if (kind === "remote" || kind === "link") {
      tools.partners.push(String(ref));
      toolTokens += ASSUME.partnerTool;
    } else if (kind === "mcp") {
      tools.servers += 1;
      toolTokens += ASSUME.mcpServer;
    }
  }
  // Files built for an older runtime do not say which agent uses which action. There, every
  // agent gets all of them.
  if (!namesActions) {
    const all = Array.isArray(manifest?.actions?.agentTools) ? Math.min(manifest.actions.agentTools.length, 200) : 0;
    tools.website = all;
    toolTokens += all * ASSUME.websiteTool;
  }
  if (cruse) toolTokens += ASSUME.widgetTool;
  const told = textTokens(spec.instructions) + textTokens(spec.command) + (cruse ? ASSUME.runtimeNote : 0);
  const steps = Number.isInteger(spec.max_steps) && spec.max_steps > 0 ? Math.min(spec.max_steps, 1000) : ASSUME.defaultSteps;
  return { name, told, toolTokens, perStep: told + toolTokens, steps, tools };
}

/** Describe a site's network in the terms the price depends on. */
export function describeSite({ manifest = null, network }) {
  const list = network.config.tools;
  const namesActions = list.some((agent) => typeof agent?.toolbox === "string" && agent.toolbox.startsWith("website_"));
  const cruse = Boolean(network.config.cruse);
  const front = network.findFrontMan();
  const agents = [];
  const seen = new Set();
  const queue = [front];
  while (queue.length) {
    const name = queue.shift();
    if (seen.has(name) || !network.getAgentSpec(name)) continue;
    seen.add(name);
    const agent = weighAgent(network, name, { manifest, cruse, namesActions });
    agents.push(agent);
    queue.push(...agent.tools.helpers);
  }
  const partners = [...new Set(agents.flatMap((agent) => agent.tools.partners))];
  const model = network.getAgentSpec(front).llm_config?.model_name || network.config.llm_config?.model_name || "";
  return { front: agents[0], helpers: agents.slice(1), partners, servers: agents.reduce((sum, agent) => sum + agent.tools.servers, 0), model: String(model).slice(0, 120) };
}

const looksThingsUp = (agent) => agent.tools.website + agent.tools.other + agent.tools.servers > 0;

/** One agent taking `steps` steps: each one re-sends everything so far, plus the last result. */
function walk(agent, steps, { result, written, last }) {
  let input = 0;
  let output = 0;
  let prompt = agent.perStep + ASSUME.question + 2 * ASSUME.message;
  for (let step = 1; step <= steps; step++) {
    input += prompt;
    output += step === steps ? last : written;
    prompt += written + result + 2 * ASSUME.message;
  }
  return { agent: agent.name, steps, input, output };
}

function typicalPlan(site) {
  const { front } = site;
  const helper = site.helpers.find((agent) => front.tools.helpers.includes(agent.name));
  if (helper) {
    return [
      { agent: front, steps: looksThingsUp(front) ? 3 : 2, why: looksThingsUp(front) ? "looks something up, hands the job over, then answers" : "hands the job over, then answers" },
      { agent: helper, steps: looksThingsUp(helper) ? 3 : 1, why: looksThingsUp(helper) ? "looks something up, does the job, then reports back" : "does the job and reports back" },
    ];
  }
  if (looksThingsUp(front)) return [{ agent: front, steps: 4, why: "looks something up, checks it, does the job, then answers" }];
  return [{ agent: front, steps: 1, why: "answers from what it was told. It has no tools of its own" }];
}

/**
 * Price one question on one model.
 *
 * Returns { least, typical, most }, each with calls, input and output tokens, a middle
 * price and a low to high range, and `steps`: the working, in words and numbers.
 */
export function priceQuestion(site, price) {
  const thinking = price.thinks ? ASSUME.thinking : 0;
  const cap = price.maxOutput || Infinity;
  const total = (runs) => runs.reduce((sum, run) => ({ calls: sum.calls + run.steps, input: sum.input + run.input, output: sum.output + run.output }), { calls: 0, input: 0, output: 0 });
  const priced = ({ calls, input, output }, more) => {
    // Rates can rise for very long prompts, so price an average step and multiply.
    const cost = (share) => Math.round(costOf({ ...price, perCall: 0 }, { input: Math.round((input / calls) * share), output: 0 }) * calls
      + output * share * mostPerOutputToken(price, input / calls) + calls * (price.perCall || 0));
    return { calls, input: Math.round(input), output: Math.round(output), middle: cost(1), low: cost(LOW), high: cost(HIGH), ...more };
  };

  const leastRun = walk(site.front, 1, { result: 0, written: 0, last: ASSUME.shortAnswer });
  const least = priced(total([leastRun]), {
    steps: [{ agent: site.front.name, calls: 1, why: "answers straight away, without looking anything up" }],
  });

  const plan = typicalPlan(site);
  const runs = plan.map(({ agent, steps }) => walk(agent, steps, { result: ASSUME.result, written: ASSUME.toolCall + thinking, last: ASSUME.answer + thinking }));
  const typical = priced(total(runs), {
    steps: plan.map(({ agent, steps, why }, i) => ({ agent: agent.name, calls: steps, input: runs[i].input, output: runs[i].output, why })),
  });

  // The most the runtime allows. Only an agent that can call others can start more runs.
  const team = [site.front, ...site.helpers];
  const canCallOthers = site.helpers.length + site.partners.length > 0;
  const longest = Math.max(...team.map((agent) => agent.steps));
  const hasTools = looksThingsUp(site.front) || canCallOthers;
  const agentRuns = canCallOthers ? ASSUME.agentRuns : 1;
  const byRules = hasTools ? site.front.steps + (agentRuns - 1) * longest : 1;
  const byClock = Math.floor(ASSUME.seconds / ASSUME.secondsPerStep) * (canCallOthers ? ASSUME.atOnce : 1);
  const calls = Math.min(byRules, byClock);
  const written = Math.min(ASSUME.toolCall + ASSUME.bigThinking, cap);
  const perStep = team.reduce((sum, agent) => sum + agent.perStep, 0) / team.length;
  const stepsEach = Math.min(longest, calls);
  const growth = ((stepsEach - 1) / 2) * (ASSUME.bigResult + written);
  const average = perStep + ASSUME.question + 2 * ASSUME.message + growth;
  const most = priced({ calls, input: average * calls, output: written * calls }, {
    byRules, byClock, agentRuns, stepsEach, average: Math.round(average), bound: byRules <= byClock ? "rules" : "clock",
  });
  return { least, typical, most };
}

// --- saving a site as numbers ----------------------------------------------------------

/**
 * Everything the price depends on, as a few numbers: no names and no texts. One row an
 * agent, the front agent first: tokens sent each step, step limit, how many look-up tools
 * it has, which rows it can call, and how many partner sites it can call.
 */
export function packShape(site) {
  const agents = [site.front, ...site.helpers];
  return agents.map((agent) => [
    agent.perStep, agent.steps, agent.tools.website + agent.tools.other + agent.tools.servers,
    agent.tools.helpers.map((name) => agents.findIndex((other) => other.name === name)).filter((index) => index >= 0),
    agent.tools.partners.length,
  ]);
}

/** The other way round. priceQuestion() gives the same answer for the result. */
export function unpackShape(rows, partners = 0) {
  const name = (index) => (index ? `helper ${index}` : "front agent");
  const agents = rows.map(([perStep, steps, lookups, helpers, partnerCount], index) => ({
    name: name(index), perStep, steps,
    tools: { website: lookups, other: 0, servers: 0, helpers: helpers.map(name), partners: Array(partnerCount).fill("") },
  }));
  return { front: agents[0], helpers: agents.slice(1), partners: Array(partners).fill(""), servers: 0, model: "" };
}

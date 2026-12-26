// The look-ups this site offers to agents: its own, and any other site's.
//
// Each one is described here once. The page registers them for its own agents, and the
// bridge registers the same ones for other sites. They only read public files and work
// out numbers. They change nothing and know nothing about the visitor.

const PLACE = { type: "string", minLength: 2, maxLength: 500, description: "The site's web address, or its name on the official list, such as Rayo." };
const MODEL = { type: "string", maxLength: 120, description: "An AI model, such as google/gemini-3.8-flash. Leave it out for the model most sites use." };
const input = (properties, required = []) => ({ type: "object", additionalProperties: false, required, properties });

export function lookUps(desk) {
  return [
    {
      name: "check_price",
      description: "Work out what one question to an agentic site costs: the least, a typical and the most, with the sums. Reads the site's published files. Call it before asking another site something, or when someone asks what a site costs.",
      effect: "read",
      inputSchema: input({ address: PLACE, model: MODEL }, ["address"]),
      execute: (args) => desk.checkPrice(args),
    },
    {
      name: "compare_sites",
      description: "Price one question to each of two to five sites on the same model, cheapest first.",
      effect: "read",
      inputSchema: input({ addresses: { type: "array", minItems: 2, maxItems: 5, items: PLACE }, model: MODEL }, ["addresses"]),
      execute: (args) => desk.compareSites(args),
    },
    {
      name: "compare_models",
      description: "Price one question to one site on several AI models, cheapest first. Without models, it uses eight well-known ones.",
      effect: "read",
      inputSchema: input({ address: PLACE, models: { type: "array", minItems: 1, maxItems: 10, items: MODEL } }, ["address"]),
      execute: (args) => desk.compareModels(args),
    },
    {
      name: "search_price_list",
      description: "Search the saved prices of the sites on the official list, by name or address. Use it for the cheapest or dearest sites, or to look up a name. It does not know what a site does.",
      effect: "read",
      inputSchema: input({ text: { type: "string", maxLength: 80, description: "Part of a name or address. Leave it out for all sites." }, order: { type: "string", enum: ["cheapest", "dearest", "name"] }, count: { type: "integer", minimum: 1, maximum: 20 }, model: MODEL }),
      execute: (args) => desk.searchPriceList(args),
    },
  ];
}

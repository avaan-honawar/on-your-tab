# Decisions

What was decided, why, and what it rests on. Newest topics are at the end.

## 1. Has this been done already?

Checked on 27 December 2026, before any code was written. The official list
(`docs/agentic_websites.md`) names 335 sites. None is called "On Your Tab", and none of
the 335 descriptions offers visitors the price of a question before they ask it. These
come closest. I read their public source or README where I could get it.

| Site | What it does | How this differs |
|---|---|---|
| KeyDiode / DiodeLedger | Protects a visitor's key from theft. It has a session ceiling, $0.50 by default. | The closest. In the published source, each call counts as a flat $0.001 whatever the model or size. I found no price before asking and no split by agent. Its "Shadow-Spend" compares two records to spot a stolen key. |
| OCTOPUS Chaos Lab | Simulated failures, including a "budget storm". | Its README says it does not meter or stop the assistant's own model calls. |
| AgentTrust | Trust scores. Its description mentions optional "LiLight" spend guardrails. | **Not verified.** The page is an empty shell without scripts and I could not find that part's source. |
| Pricing Beacon | Looks up live model prices. | Prices models, not questions to a site. It is used here as a partner, for a second opinion. |
| SpendLens Desk | Monthly cloud and AI estimates from a `package.json`. | For developers planning a bill, not visitors asking a question. |
| RungLab Trust Peer | Weighs the tool lists of MCP servers at a fixed price. | One part of the sum, at one price. |
| Provider key limits (OpenRouter, Otari) | A cap on a whole key. | A good second safety net. It cannot say what one question, agent or partner cost. |

So the claim made in the entry is narrow: no listed site offers this, and the closest one
counts a flat amount per call. It is not "nobody has thought of spending limits".

## 2. What the official runtime does about cost

Read in `site/runtime`, commit `3655714`:

- It keeps the provider's token count in its developer log.
- A partner's consent card shows a rough token guess. It shows money only for the mock
  model. The official linking guide says the guess counts only the request, and that a
  real call used about 2,500 tokens.
- `runner.js` has an `estimateRemoteCost()` with prices for seven models. Nothing calls it.
- Its limits are counts and time: 24 agent runs, 4 partner calls, 12 steps for each agent,
  90 seconds. None of them is money.
- Spec section 6 asks for a visible stop on "an over-budget request". Section 7 lists cost
  controls as work still to do.

## 3. Where the prices come from

OpenRouter's public list. It needs no key and any web page may read it. Its FAQ says it
passes the providers' prices through without a markup, and that credits are US dollars.
A model used through another provider is matched by name and marked as matched. A model
with no public price gets no price: it is never guessed.

## 4. Counting tokens without a tokenizer

Every model family has its own tokenizer, and shipping them all would weigh more than the
rest of the site. So there are two numbers:

- **An estimate with a range**, for prices shown to people. It is checked against a real
  tokenizer in `tests/tokens.test.mjs`.
- **A ceiling**, for holding money before a call. A text never has more tokens than bytes,
  because current tokenizers work on bytes or fall back to them. This is about four times
  too high for English on a first call, so after that the provider's own count of the
  earlier messages is used and only the new part is held at the ceiling.

The provider's count replaces both when it arrives.

## 5. What "typical" and "most" mean

- **Typical** is one job: look something up, do it, answer, with one specialist if the site
  has any. For the official guesthouse example this gives 20,658 prompt tokens. The
  official docs measured 17,000 for cancelling and 30,000 for booking on that same network.
- **Most** is what the runtime's own rules allow, or what fits in 90 seconds at two seconds
  a step with four at once, whichever is less. It is a limit of the rules, not a forecast.

`tests/runtime-sizes.test.mjs` runs the official runtime itself and fails if either the
sizes or the limits used here stop being true.

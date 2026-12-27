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
| Provider key limits (OpenRouter, Otari) | A cap on a whole key. Otari's open-source gateway also sets aside the most a request can cost before it is sent, which is the same idea as here. | A good second safety net, and worth using too. It sees a key, not a question: it cannot say which agent or partner site spent the money, and the visitor does not see it happen. |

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

- **Live prices** come from OpenRouter's public API, read by the visitor's own browser. It
  needs no key and any web page may read it. Its FAQ says it passes the providers' prices
  through without a markup, and that credits are US dollars.
- **The saved copy**, for when that cannot be reached, comes from
  [models.dev](https://github.com/sst/models.dev), an open database under the MIT licence.
  OpenRouter's terms do not allow copying from its service, so nothing of it is stored
  here. On 27 December 2026 the two agreed on the input and output price of 377 of 391
  models. Six differed and eight were missing.
- **What the provider says it billed** comes before both. Otari and OpenRouter send that
  amount with the last part of a reply, and the receipt uses it as it is. If it is more
  than the public price, the next calls are held at that provider's own rate.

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

## 6. The meter

- **It wraps `fetch`, before the runtime loads.** That is the only place where every
  model call passes, whoever wrote the site. The official runtime stays as it is, so a
  site can add the meter without touching its agents.
- **It sets money aside before a call, not after.** The runtime runs up to four calls at
  once. A meter that only adds up afterwards would see the limit pass four times over. So
  each call first takes the most it could cost, and gives back the rest when its real cost
  is known.
- **It keeps a little back for the answer.** Money that only the site's own front agent
  may use, at most 30% of the limit. When a partner is cut off, the visitor still gets a
  reply instead of an error.
- **A missing price is asked for, never guessed.** With a limit set and no price for the
  model, nothing is sent until the visitor types the price in or turns the limit off.
- **It adds two fields to a request:** a cap on the reply, so the provider itself stops in
  time, and a request to report token counts. If a provider refuses one, it is asked again
  its own way.
- **It never opens the headers**, where the key is, and never reads the runtime's key
  storage. A test watches for that.
- **One file, copied to your own site.** Loading a money meter from someone else's server
  would mean trusting that server with every request.

## 7. The agent network

- **Four small agents**, because everything they are told is sent again on every step, on
  the visitor's key. Each stays under 2,000 tokens a step, and a test holds them to it.
- **Two partner sites:** Rayo finds agentic sites, Pricing Beacon gives a second opinion
  on what models cost. Both are contacted only after a yes, and never more than once a
  message.
- **`set_limit` is marked irreversible.** The limit itself can be changed back, but money
  that agents spend under a higher one cannot. So the browser asks first, every time.
- **No CRUSE block.** Generated forms would add tokens to every step and help nobody here.
  The official builder gives a warning about it, which is fine.
- **Other sites can use the four look-ups** through the official action bridge: check a
  price, compare sites, compare models, search the list. All are read-only. The bridge
  refuses private and local addresses, so it cannot be used to look around someone's
  network.

## 8. A partner's price on the consent card

The official card guesses the size of the request alone. Here it shows what one question
to that partner typically costs, from this project's own list. If an address holds
several sites, the dearest counts. If the price takes over 1.5 seconds, the card keeps the
official guess rather than making the visitor wait.

## 9. The simulation

There is no AI key in this project, and judges may not have one either. So:

- The stand-in answers behind the meter, at the last step before the network. Everything
  else is the real thing: the official runtime, the agents, their tools, the consent
  cards and the meter.
- It is called a simulation wherever it appears, on the receipts too.
- The chat never starts one by itself. Asking for a sample without a key does.
- When a partner is asked, the stand-in uses the search tool that site really shares.
- The pale plates over the limit are not invented. The same question was run once with no
  limit, and `site/demo/run.json` holds what each step cost.

## 10. The price list

It is a price list, not a ranking of good and bad. It holds names, dates and numbers, all
on one common model so that sites compare like for like. The files were read once, at one
request a second. Nobody's prompts were kept, only their weight and a fingerprint of the
file.

## 11. Design

- **One idea, everywhere: plates.** In the tower, the receipt and the stack beside the chat,
  a plate is one call to the model and its thickness is what it cost.
- **"At most" is a field of plates**, each the price of one typical question, because "188
  times as much" is easier to see than to read. In the price list a plate is one site. Both
  pictures say so.
- **Small estimates have two digits.** "0.413¢" would claim more than the sum can know.
- **The meter's button appears** only once something could cost money.
- **The 3D is drawn by under 500 lines of WebGL** written for this page, with a flat
  drawing where WebGL is missing. A 3D library would weigh more than all of the page's own
  code.
- **With reduced motion**, every section shows its finished state at once.
- **On a phone** the price list has fewer, taller columns, and the samples come before the
  chat.

## 12. Other choices

- The site's address is written once, in `site.config.json`. One command puts it
  everywhere.
- There is no separate "runaway" site to test against. A very low limit shows the same
  thing with a real key.
- The work was paused and picked up again on the same day, 27 December 2026.
- The notes for the person entering (the text to paste, the video script, a study guide)
  are not in the public code. They are not about the code, and the README says how AI was
  used.

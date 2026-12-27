# On Your Tab

**Agents run in your tab. They also run up your tab.**

On an agentic website, the AI agents run in your browser, usually on your own AI key. When
they ask another site's agents for help, those run on your key too. Nobody tells you what
a question will cost. On Your Tab does three things about that:

1. **A price before you ask.** Paste a site's address and see what one question costs.
2. **A live meter while the agents work.** Every call, by agent and by site.
3. **A hard stop at your limit.** You still get an answer.

![A simulated question. A partner site's agent kept going and was cut off at 4.75 cents, under a 5 cent limit. Without the limit it would have reached 28.8 cents.](media/1-stopped-at-your-limit.jpg)

**[Open the live page](https://avaan-honawar.github.io/on-your-tab/)**. It needs no key and no account to look around.

Built for the [Open Agentic Web Challenge](https://cognizant-agenticweb.devpost.com/), on
the [Agentic Web](https://github.com/cognizant-ai-labs/agentic-web) specification, profile
0.3.

> **What has not been measured:** real spending. No AI key was used to build or test this.
> Prices are estimates, and the runs on the page are simulations and say so. The
> [five-minute test](#a-five-minute-test-with-a-real-key) below checks it with your own key.

## The problem, in numbers

The estimates in [`site/prices/`](site/prices/) cover 332 of the 335 sites on the official
list, all priced on the model most of them use.

| One question | Middle site | Highest |
|---|---|---|
| Typical | about 0.3¢ | about 0.8¢ |
| The most the official runtime's own limits allow | about 58¢ | about $1.76 |

So a question is nearly always cheap, and nothing on the page warns you of the time it is
not. A large model costs more again: a typical question to this very site is about 0.2¢ on
the model above and about 7¢ on Claude Opus 5.6, where the most is about $12.

The specification asks sites to stop "an over-budget request" (section 6) and lists cost
controls as work still to do (section 7). The official runtime limits steps and time. It
has no limit in money.

## Add the meter to your site

Copy [`site/meter/on-your-tab.js`](site/meter/on-your-tab.js) next to your page and put one
line above your other scripts:

```html
<script src="on-your-tab.js" data-limit="5"></script>
```

That is all. The official runtime is not changed. The file is 26 KB compressed and has no
dependencies.

| Option | What it does |
|---|---|
| `data-limit="5"` | Cents a question may cost to begin with, or `none`. The visitor can change it. |
| `data-corner="left"` | Which bottom corner the meter sits in. |
| `data-look="dark"` | `light`, `dark` or `auto`. |
| `data-prices="prices.json"` | Your own copy of the price list, for when the public one is down. |
| `data-panel="none"` | No meter on screen. Draw your own with `window.onYourTab`. |

`window.onYourTab` has `getLimit()`, `setLimit(cents)`, `receipt()`, `receipts()` and
`on(listener)`.

**How it stops in time.** Before each call, the meter sets aside the most that call could
cost. If the money left cannot cover it, the call is not sent. When the reply is complete,
the real cost is written down and the rest is released. This holds when several agents work
at once. A small part of the limit is kept back, so the site's own agent can still answer.

**What it reads.** The size of each request, the token counts that come back, and the
amount billed where the provider states it (Otari and OpenRouter do). It never opens the
request headers, where your key is. It stores and sends nothing you ask.

## The other parts

- **Price check.** Reads a site's public manifest and network file and gives the least, the
  typical and the most, with every step of the sum. No key needed.
- **Assistant.** A front agent and three specialists. They price and compare sites, compare
  models, change your limit after you confirm, and explain your last receipt. With your
  consent they ask two partner sites, [Rayo](https://akshit9162.github.io/rayo/) and
  [Pricing Beacon](https://pricing-beacon-hub.github.io/).
- **For other sites' agents.** Four read-only look-ups are shared through the official
  action bridge, so an agent can check a price before it calls someone.
- **Price list.** The same sum for every listed site, as
  [JSON](site/prices/sites.json) and [CSV](site/prices/sites.csv).
- **Badge.** A small "about 0.2¢ a question" that a site can show.

## Run it

You need Node 22 or newer. There is nothing to install.

```bash
node tools/serve.mjs
```

Then open <http://localhost:8080/>. Without a key, choose **Use the simulation** in the
assistant section. [DEPLOY.md](DEPLOY.md) says how to put it online.

## How it uses the specification

| Part of the specification | Here |
|---|---|
| Public manifest and agent network | [`agent-manifest.json`](site/agent-manifest.json), [`on_your_tab.network.json`](site/on_your_tab.network.json), built from [`on_your_tab.hocon`](site/on_your_tab.hocon) |
| Runtime in the browser | [`runtime/`](site/runtime/), the official one, unchanged |
| The visitor's own model and key | The official settings panel, in the assistant section |
| Agents that act on the site | Eight actions in [`site-actions.js`](site/site-actions.js). `set_limit` is marked irreversible and asks first |
| Work with other sites | Two partners, with consent. The card shows what the partner typically costs |
| Called by other sites | [`bridge/`](site/bridge/), four read-only look-ups |

## What was checked

| Check | Result on 27 December 2026 |
|---|---|
| Official conformance checker on the live page, `--scripted-only` | `Result: PASS` ([full output](docs/conformance-live.txt)). In this mode a script plays the model, so it does not show that a real model accepts the page's requests |
| Tests (`node --test tests/*.test.mjs`) | 111 of 111 pass. They cover the price sums, the token counts, the limit with several calls at once and with streamed replies, hostile files, and the real runtime with the agents |
| Limit, with the real runtime and a simulated AI provider | Never passed, at 11 different limits from 0.05¢ to 15¢ |
| Browsers | Chrome 159 and Safari's engine (WebKit), at laptop and phone size |
| Keyboard and reduced motion | Looked at in Chrome |

## A five-minute test with a real key

Use a key with a low limit of its own, on a provider you trust.

1. Open the page. In the assistant section, open the AI model settings and save the key.
2. Open the meter in the corner and set the limit to 0.1¢.
3. Ask: *Find a site that can explain a bank letter, and tell me what asking it would cost.*
   Allow the partner. The meter should stop it, the assistant should still answer, and the
   total should be under 0.1¢.
4. Set the limit to 5¢ and ask *What does one question to Rayo cost?*
5. Open the meter, press **Copy receipt**, and compare it with your provider's own usage
   page.

If they differ by more than rounding, the receipt is wrong and we would like to know.

## Limits

- **Estimates are approximate.** Without a model's own tokenizer, a token count can only be
  estimated, so each price comes with a range. "Typical" assumes an ordinary number of
  steps.
- **The first call to a dearer provider.** If a provider charges more than the public
  price, the first call can pass its share by the difference. After that the meter uses the
  provider's own rate.
- **Hidden thinking.** If a model thinks without showing it and ignores the cap on its
  reply, the meter learns the size only at the end.
- **It counts model calls.** A paid tool on another server is not a model call and is not
  counted.
- **Your provider's bill is the one that counts.** Keep a limit on the key itself too.

## Files

`site/` is the whole website. `site/meter/src/` is the meter's source, `site/lib/` the price
sums, `site/app/` the page, `site/demo/` the simulation. `tools/build.mjs` makes the
generated files, and `node tools/build.mjs --check` says if one is out of date.
[DECISIONS.md](DECISIONS.md) says why things are the way they are.

## Credits

The [Agentic Web runtime](https://github.com/cognizant-ai-labs/agentic-web) is by Cognizant
AI Lab (Apache 2.0). Live prices are from [OpenRouter](https://openrouter.ai/models), saved
prices from [models.dev](https://models.dev) (MIT). Details are in [NOTICE.md](NOTICE.md).
Everything else is under the [MIT licence](LICENSE).

**Use of AI:** this project was built with Claude Code, Anthropic's AI coding tool. It
suggested the idea and wrote the code, the tests, the text and the scripts that took the
pictures. The person entering it chose the challenge and the direction of the design.

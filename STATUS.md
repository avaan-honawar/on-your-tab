# Status: stopped, unfinished

The build was stopped on 27 December 2026. Nothing was published, pushed or submitted.

## What works

- **The meter** (`site/meter/on-your-tab.js`, made from `site/meter/src/`). It counts the cost of each model call, keeps a receipt for each agent and site, and stops at a limit. Tested in Node with the unchanged official runtime and a simulated AI provider. The total stayed under the limit at all 11 limits tested.
- **The simulation** at the top of the page. Looked at in Chrome at laptop and phone sizes.
- **The price check.** Looked at in Chrome, with this site and with one other live site (Rayo).
- **The receipt section** that separates as you scroll. Looked at in Chrome at laptop and phone sizes.
- **The price survey.** 332 of the 335 listed sites were read. The estimates are in `site/prices/` as JSON and CSV, dated 2026-12-26 (UTC).

## What is left

- **Assistant section:** the page has its frame, but the official chat is not connected. The agent network, its actions and the bridge for other sites are written, and the network builds with the official tool with one warning (no CRUSE block). No agent has run them, and they have no tests of their own.
- **Price list section:** the data is ready, but the picture, search and table are empty.
- **Consent card:** showing a partner's price on it is planned, not built.
- **Checks not done:** the official conformance checker, Safari's engine, keyboard use, reduced motion, and the meter's opened panel, which has not been looked at in a browser.
- **Files not written:** README, DEPLOY, SUBMISSION, VIDEO, EXPLAIN, the gallery pictures and `site/og.png`, which the page refers to. `DECISIONS.md` lacks the later decisions.
- **Real spending was never measured.** No AI key was used. Every cost is an estimate or a simulation.
- If the project is reused, the page's footer still says it was built for the challenge, and `site.config.json` holds an address that is not online.

## How to run it

Last run with Node v22.13.0. There is nothing to install.

    node --test tests/*.test.mjs     # 88 of 88 passed on 27 December 2026
    node tools/build.mjs --check     # are the generated files up to date?
    node tools/serve.mjs             # then open http://localhost:8080/

The build check also uses a copy of the official repository in `../_reference/agentic-web`. Without it, that part is skipped.

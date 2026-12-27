// Takes the gallery pictures (3:2), the thumbnail and the share image from the real page.
//
//   node tools/serve.mjs --port 8093 &
//   node tools/qa/pictures.mjs [name …]
//
// Everything shown is the site itself. The runs in the pictures are its simulations.

import { mkdirSync, writeFileSync } from "node:fs";
import { open, sleep } from "./chrome.mjs";

const SITE = process.env.SITE || "http://localhost:8093/";
const only = new Set(process.argv.slice(2));
const folder = new URL("../../media/", import.meta.url);
mkdirSync(folder, { recursive: true });

const still = "document.documentElement.style.scrollBehavior = 'auto';";
const to = (selector, block = "center") => `${still} document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: ${JSON.stringify(block)} }); 1`;
const style = (css) => `document.head.append(Object.assign(document.createElement("style"), { textContent: ${JSON.stringify(css)} })); 1`;
const sample = (i) => `document.querySelectorAll("#assistant-samples button")[${i}].click(); 1`;

const CARD = `
  .nav, .demo, .lead, .hero-words > p { display: none !important; }
  body { overflow: hidden; }
  .hero { min-height: 100vh !important; padding-top: 0 !important; padding-bottom: 0 !important; align-items: center !important; }
  .hero-words { align-self: center !important; }
  .hero h1 { font-size: 78px !important; }
  .hero-stage .total { width: 200px !important; }
  .hero h1::before { content: "On Your Tab"; display: block; margin-bottom: 26px; font-size: 25px; letter-spacing: -.01em; font-weight: 600; line-height: 1; }
  on-your-tab { display: none !important; }`;

const PICTURES = [
  { name: "1-stopped-at-your-limit", size: "1374x916@2", steps: [[null, 8200]] },
  { name: "2-price-check", size: "1500x1000@2", url: "?site=https://akshit9162.github.io/rayo/", steps: [[null, 4200], [to("#check", "start"), 1800]] },
  { name: "3-receipt", size: "1500x1000@2", steps: [[`${still} scrollTo(0, document.getElementById("meter").offsetTop + document.querySelector(".meter-scroll").offsetHeight - innerHeight); 1`, 1800]] },
  { name: "4-assistant", size: "1500x1000@2", steps: [[to(".assistant-frame", "start"), 500], [sample(0), 4800], [sample(1), 4800], [sample(4), 3600]] },
  { name: "5-price-list", size: "1500x1000@2", steps: [[to("#prices-stage", "end"), 4200], [`(() => { const box = document.getElementById("prices-stage"); const r = box.getBoundingClientRect(); box.dispatchEvent(new PointerEvent("pointermove", { clientX: r.left + r.width * 0.36, clientY: r.top + r.height * 0.5, bubbles: true })); })(); 1`, 900]] },
  { name: "6-one-line", size: "1140x760@2", steps: [[to("#add", "start"), 900]] },
  { name: "thumbnail", size: "1200x800@2", steps: [[style(CARD.replace("78px", "76px")), 8200]] },
  { name: "og", size: "1200x630@1", png: true, out: new URL("../../site/og.png", import.meta.url), steps: [[style(CARD.replace("78px", "72px")), 8200]] },
];

for (const { name, size, url = "", steps, png, out } of PICTURES.filter(({ name }) => !only.size || only.has(name))) {
  const page = await open(size, {});
  try {
    await page.goto(new URL(url, SITE).href, 900);
    for (const [script, wait] of steps) { if (script) await page.eval(script); await sleep(wait); }
    const file = out || new URL(`${name}.${png ? "png" : "jpg"}`, folder);
    const picture = await page.shot(png ? { format: "png", quality: undefined } : { quality: 90 });
    writeFileSync(file, picture);
    console.log(`${name}: ${size}, ${Math.round(picture.length / 1024)} KB${page.errors.length ? `, page errors: ${page.errors.length}` : ""}`);
  } finally { await page.close(); }
}

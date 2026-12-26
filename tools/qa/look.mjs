// Takes pictures of the page in headless Chrome.
//
//   node tools/qa/look.mjs <folder> '[{"name":"hero","size":"1440x860","wait":9000}]'
//
// Each job may have: name, size ("1440x860@2"), url, reduced, nojs, wait (ms after
// loading), steps [{ eval, wait, shot }], full (the whole page), png.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { open, sleep } from "./chrome.mjs";

const [folder, jobs = "[]"] = process.argv.slice(2);
const BASE = process.env.SITE || "http://localhost:8093/";
mkdirSync(folder, { recursive: true });

for (const job of JSON.parse(jobs)) {
  const page = await open(job.size || "1440x860", { reduced: job.reduced, nojs: job.nojs });
  try {
    await page.goto(new URL(job.url || "", BASE).href, job.wait ?? 2500);
    const shoot = async (name, options = {}) => {
      const kind = job.png ? { format: "png", quality: undefined } : {};
      writeFileSync(join(folder, `${name}.${job.png ? "png" : "jpg"}`), await page.shot({ ...kind, ...options }));
    };
    if (!job.steps) await shoot(job.name, job.full ? { captureBeyondViewport: true, clip: { x: 0, y: 0, width: page.W, height: await page.eval("document.documentElement.scrollHeight"), scale: 1 } } : {});
    for (const [i, step] of (job.steps || []).entries()) {
      if (step.eval) { const value = await page.eval(step.eval); if (value !== undefined && value !== null) console.log(`${job.name} ${step.shot || i}:`, typeof value === "string" ? value : JSON.stringify(value)); }
      await sleep(step.wait ?? 300);
      if (step.shot) await shoot(`${job.name}-${step.shot}`);
    }
    if (page.errors.length) console.log(`${job.name}: ERRORS`, page.errors);
  } finally { await page.close(); }
}

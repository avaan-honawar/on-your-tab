// A small badge that a site can show beside its assistant: "about 0.2¢ a question".
// It is one plain SVG with its date, so it needs no script and tracks nobody.

import { formatEstimate } from "../lib/money.js";
import { BASE } from "./page.js";

const escape = (text) => String(text).replace(/[&<>"']/g, (sign) => `&#${sign.charCodeAt(0)};`);
let current = null;

export function badgeSvg({ price, date }) {
  const words = `About ${formatEstimate(price)} a question`;
  const width = Math.round(46 + words.length * 7.3 + 14);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="34" viewBox="0 0 ${width} 34" role="img" aria-label="${escape(words)}, estimated by On Your Tab on ${date}"><title>${escape(words)}. Estimated by On Your Tab on ${date}</title><rect x=".5" y=".5" width="${width - 1}" height="33" rx="16.5" fill="#fff" stroke="#dfe0e3"/><rect x="14" y="21.5" width="16" height="3" rx="1.5" fill="#14181f"/><rect x="14" y="17" width="16" height="3" rx="1.5" fill="#2f6bff"/><rect x="14" y="11" width="16" height="4.4" rx="1.6" fill="#ee5a33"/><rect x="12" y="8" width="20" height="1.4" rx=".7" fill="#8fa9a2"/><text x="40" y="21.6" font-family="system-ui,-apple-system,Segoe UI,sans-serif" font-size="13.5" font-weight="560" fill="#14181f" textLength="${width - 40 - 15}" lengthAdjust="spacingAndGlyphs">${escape(words)}</text></svg>`;
}

/** The HTML a site pastes: the badge, linked to its own price check. */
export function badgeHtml({ site, address, price, date }) {
  return `<a href="${escape(`${BASE}?site=${encodeURIComponent(address)}`)}" title="${escape(`How the price of a question to ${site} was worked out`)}">${badgeSvg({ price, date })}</a>`;
}

export function drawBadge({ site, address, price }) {
  current = { site, address, price, date: new Date().toISOString().slice(0, 10) };
  const picture = new DOMParser().parseFromString(badgeSvg(current), "image/svg+xml").documentElement;
  document.getElementById("badge-preview").replaceChildren(document.importNode(picture, true));
}

export async function copyBadge({ currentTarget: button }) {
  if (!current) return;
  await copyText(button, badgeHtml(current));
}

/** Put text on the clipboard and say so on the button. */
export async function copyText(button, text) {
  const before = button.dataset.words ||= button.textContent;
  try { await navigator.clipboard.writeText(text); button.textContent = "Copied"; } catch { button.textContent = "Could not copy"; }
  setTimeout(() => { button.textContent = before; }, 1800);
}

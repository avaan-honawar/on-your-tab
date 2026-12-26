// Money, counted in whole picodollars.
//
// One US dollar is 1,000,000,000,000 picodollars. Model prices are fractions of a
// millionth of a dollar per token, so ordinary decimal arithmetic would drift. Whole
// numbers do not: sums stay exact up to about $9,000, which is far above any limit here.

export const DOLLAR = 1e12;
export const CENT = 1e10;

const DECIMAL = /^(\d{1,15})(?:\.(\d{1,40}))?(?:[eE]([+-]?\d{1,2}))?$/;

/**
 * Read a price in dollars, such as "0.00000015", as whole picodollars.
 * Anything finer than a picodollar is rounded up, so a price is never understated.
 * Returns null for anything that is not a plain, non-negative number. Some price lists
 * use "-1" for "it depends", and that must not turn into a discount.
 */
export function picoFromDollars(value) {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0) return null;
    value = String(value);
  }
  if (typeof value !== "string") return null;
  const match = DECIMAL.exec(value.trim());
  if (!match) return null;
  const [, whole, fraction = "", exponent = "0"] = match;
  const digits = BigInt(whole + fraction);
  const shift = 12 + Number(exponent) - fraction.length;
  let pico;
  if (shift >= 0) pico = digits * 10n ** BigInt(shift);
  else {
    const unit = 10n ** BigInt(-shift);
    pico = (digits + unit - 1n) / unit;
  }
  return pico <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(pico) : null;
}

/** Cents, as typed by a person, to whole picodollars. Returns null if it is not a usable amount. */
export function picoFromCents(cents) {
  const number = typeof cents === "string" ? Number(cents.trim() || NaN) : cents;
  if (typeof number !== "number" || !Number.isFinite(number) || number < 0) return null;
  const pico = Math.round(number * CENT);
  return Number.isSafeInteger(pico) ? pico : null;
}

/**
 * Money for people: "0.42¢", "12.4¢", "$1.24", "$1,240".
 * A real amount too small to show is "<0.01¢", never "0¢".
 */
export function formatMoney(pico) {
  if (typeof pico !== "number" || Number.isNaN(pico)) return "unknown";
  if (pico === Infinity) return "no upper bound";
  if (pico <= 0) return "0¢";
  const cents = pico / CENT;
  if (cents < 0.01) return "<0.01¢";
  if (cents < 9.995) return `${cents.toFixed(2)}¢`;
  if (cents < 99.95) return `${cents.toFixed(1)}¢`;
  const dollars = cents / 100;
  if (dollars < 100) return `$${dollars.toFixed(2)}`;
  return `$${Math.round(dollars).toLocaleString("en-US")}`;
}

/** An estimate, with no more digits than it deserves: "0.29¢", "2.1¢", "58¢", "$1.80". */
export function formatEstimate(pico) {
  if (!Number.isFinite(pico) || pico < CENT / 100) return formatMoney(pico);
  const cents = Number((pico / CENT).toPrecision(2));
  if (cents >= 100) return cents >= 10_000 ? `$${(cents / 100).toLocaleString("en-US")}` : `$${(cents / 100).toFixed(2)}`;
  return `${cents < 1 ? cents.toFixed(cents < 0.1 ? 3 : 2).replace(/^(0\.0\d)0$/, "$1") : cents}¢`;
}

/** A limit, without trailing zeros: "2¢", "2.5¢", "$1". */
export function formatLimit(pico) {
  const cents = pico / CENT;
  if (cents >= 100) return `$${Number((cents / 100).toFixed(2))}`;
  return `${Number(cents.toFixed(2))}¢`;
}

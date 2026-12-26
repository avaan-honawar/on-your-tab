import test from "node:test";
import assert from "node:assert/strict";
import { picoFromDollars, picoFromCents, formatMoney, formatLimit, CENT, DOLLAR } from "../site/lib/money.js";

test("a price per token becomes a whole number of picodollars", () => {
  assert.equal(picoFromDollars("0.00000015"), 150_000);
  assert.equal(picoFromDollars("0.000005"), 5_000_000);
  assert.equal(picoFromDollars("1.5e-7"), 150_000);
  assert.equal(picoFromDollars("0"), 0);
  assert.equal(picoFromDollars(0.25), 0.25 * DOLLAR);
});

test("a price finer than a picodollar is rounded up, never down", () => {
  assert.equal(picoFromDollars("0.0000000163265306122449"), 16_327);
  assert.equal(picoFromDollars("0.0000000000000000001"), 1);
});

test("a price that is not a price is refused", () => {
  for (const bad of ["-1", -1, "", " ", "free", "0x10", "1,5", "Infinity", NaN, Infinity, null, undefined, {}, [], true, "1e99", "9".repeat(20)]) {
    assert.equal(picoFromDollars(bad), null, String(bad));
  }
});

test("a million small charges add up exactly", () => {
  const each = picoFromDollars("0.00000047");
  let sum = 0;
  for (let i = 0; i < 1_000_000; i++) sum += each;
  assert.equal(sum, 0.47 * DOLLAR);
});

test("cents typed by a person", () => {
  assert.equal(picoFromCents("5"), 5 * CENT);
  assert.equal(picoFromCents(" 2.5 "), 2.5 * CENT);
  assert.equal(picoFromCents(0), 0);
  for (const bad of ["", "abc", "-2", NaN, Infinity, null, undefined, {}]) assert.equal(picoFromCents(bad), null, String(bad));
});

test("money is written for people", () => {
  assert.equal(formatMoney(0), "0¢");
  assert.equal(formatMoney(1), "<0.01¢");
  assert.equal(formatMoney(0.42 * CENT), "0.42¢");
  assert.equal(formatMoney(9.994 * CENT), "9.99¢");
  assert.equal(formatMoney(9.999 * CENT), "10.0¢");
  assert.equal(formatMoney(12.44 * CENT), "12.4¢");
  assert.equal(formatMoney(99.96 * CENT), "$1.00");
  assert.equal(formatMoney(1.24 * DOLLAR), "$1.24");
  assert.equal(formatMoney(1240 * DOLLAR), "$1,240");
  assert.equal(formatMoney(NaN), "unknown");
  assert.equal(formatLimit(2 * CENT), "2¢");
  assert.equal(formatLimit(2.5 * CENT), "2.5¢");
  assert.equal(formatLimit(DOLLAR), "$1");
});

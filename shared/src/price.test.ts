import { expect, test } from "vitest";
import { MAX_PRICE_CENTS, formatPrice, pricePerNight, readPrice, typedPrice } from "./index.ts";

test.each([
  ["1234", 123400],
  ["1234,5", 123450],
  ["1234.50", 123450],
  ["1234,05", 123405],
  ["  12,30 ", 1230],
  ["0", 0],
  ["0,01", 1],
  ["99999,99", MAX_PRICE_CENTS],
])("%j is read as %i cents", (typed, cents) => {
  expect(readPrice(typed)).toBe(cents);
});

test("an empty price is none", () => {
  for (const typed of ["", "  "]) expect(readPrice(typed)).toBeNull();
});

test.each(["1.234", "1,234", "1.234,50", "1,234.50", "€ 12", "12 €", "-5", "+5", "12,", ",5", "12,,5", "1 234", "100000", "1e3", "0x10", "twelve", "9".repeat(400)])("%j is not read as a price", (typed) => {
  expect(readPrice(typed)).toBe("invalid");
});

test("a form shows a price without a sign for thousands, with the language's decimal sign, and whole euros without decimals", () => {
  expect([typedPrice(123450, "nl"), typedPrice(123450, "en")]).toEqual(["1234,50", "1234.50"]);
  expect([typedPrice(123400, "nl"), typedPrice(123400, "en")]).toEqual(["1234", "1234"]);
  expect([typedPrice(0, "nl"), typedPrice(5, "nl"), typedPrice(MAX_PRICE_CENTS, "en")]).toEqual(["0", "0,05", "99999.99"]);
});

test("a price a form shows is read back as the same price, in both languages", () => {
  for (let cents = 0; cents <= MAX_PRICE_CENTS; cents += 997) {
    expect([readPrice(typedPrice(cents, "nl")), readPrice(typedPrice(cents, "en"))]).toEqual([cents, cents]);
  }
  expect(readPrice(typedPrice(MAX_PRICE_CENTS, "nl"))).toBe(MAX_PRICE_CENTS);
});

test("a page shows a price in the way of the language", () => {
  // Dutch has a space that does not break after the euro sign.
  expect([formatPrice(123450, "nl"), formatPrice(123450, "en")]).toEqual(["€\u00a01.234,50", "€1,234.50"]);
  expect([formatPrice(0, "nl"), formatPrice(0, "en")]).toEqual(["€\u00a00,00", "€0.00"]);
});

test("the price per night is in whole cents, half a cent up", () => {
  const nights = (count: number) => ({ arrivalDate: "2026-07-01", departureDate: `2026-07-0${1 + count}` });
  expect(pricePerNight(10000, nights(3))).toBe(3333);
  expect(pricePerNight(20000, nights(3))).toBe(6667);
  expect(pricePerNight(101, nights(2))).toBe(51);
  expect(pricePerNight(10000, nights(1))).toBe(10000);
  expect(pricePerNight(0, nights(4))).toBe(0);
});

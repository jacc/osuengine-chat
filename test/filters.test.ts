import assert from "node:assert/strict";
import { test } from "node:test";
import { ChatError, fits, readFilters } from "../src/index.ts";

const read = (text: string) => readFilters(text).filters;

test("filters: every operator, spaced or not, on the values players see", () => {
  assert.deepEqual(read("bpm>200"), { bpm: { min: 201 } });
  assert.deepEqual(read("bpm < 200"), { bpm: { max: 199 } });
  assert.deepEqual(read("BPM>=180 bpm<=220"), { bpm: { min: 180, max: 220 } });
  assert.deepEqual(read("stars<6.5"), { stars: { max: 6.49 } });
  assert.deepEqual(read("sr=>5.1"), { stars: { min: 5.1 } });
  assert.deepEqual(read("cs≤4.2 od:8"), { od: { min: 8, max: 8.09 }, cs: { max: 4.2 } });
  assert.deepEqual(read("stars>6,5"), { stars: { min: 6.51 } });
});

test("filters: = goes by the digits typed, and takes a range", () => {
  assert.deepEqual(read("stars=6"), { stars: { min: 6, max: 6.99 } });
  assert.deepEqual(read("stars=6.5"), { stars: { min: 6.5, max: 6.59 } });
  assert.deepEqual(read("stars=6.55"), { stars: { min: 6.55, max: 6.55 } });
  assert.deepEqual(read("ar=9"), { ar: { min: 9, max: 9.09 } });
  assert.deepEqual(read("ar=9-9.5"), { ar: { min: 9, max: 9.5 } });
  assert.deepEqual(read("bpm:180-200"), { bpm: { min: 180, max: 200 } });
});

test("filters: the short forms", () => {
  assert.deepEqual(read("6*"), read("stars=6"));
  assert.deepEqual(read("6-7*"), { stars: { min: 6, max: 7 } });
  assert.deepEqual(read("6.5★"), read("stars=6.5"));
  assert.deepEqual(read("180bpm"), { bpm: { min: 180, max: 180 } });
  assert.deepEqual(read("180-200bpm 6*"), read("stars=6 bpm=180-200"));
});

test("filters: lengths in minutes and seconds", () => {
  for (const two of ["2:00", "2m", "2min", "2m0s", "120", "120s", "2"]) assert.deepEqual(read(`length<=${two}`), { length: { max: 120 } }, two);
  assert.deepEqual(read("len>2.5"), { length: { min: 151 } });
  assert.deepEqual(read("len=2:00"), { length: { min: 110, max: 130 } });
  assert.deepEqual(read("len=1:30-2:30"), { length: { min: 90, max: 150 } });
});

test("filters: the other words are left, and the same filters read the same in any order", () => {
  assert.deepEqual(readFilters("farm hd bpm>200 DT").rest, ["farm", "hd", "DT"]);
  assert.deepEqual(readFilters("+hddt"), { filters: {}, rest: ["+hddt"] });
  assert.equal(JSON.stringify(read("ar>9 bpm>200 6*")), JSON.stringify(read("6* bpm>200 ar>9")));
});

test("filters: ones that can't be read or can't hold say so, without repeating them", () => {
  const said = (text: string) => {
    try {
      return JSON.stringify(read(text));
    } catch (e) {
      return e instanceof ChatError ? e.message : `not a ChatError: ${e}`;
    }
  };
  const how = said("buy-gold.example>1");
  assert.match(how, /^Filters go like/);
  assert.ok(!how.includes("gold"));
  for (const bad of ["pp>300", "bpm>fast", "bpm>", ">200", "stars=6-", "stars=6-7-8", "stars<<6", "constructor>1", "length<2:75", "bpm>99999", "x*3>2"])
    assert.equal(said(bad), how, bad);
  for (const never of ["bpm>200 bpm<200", "stars=7-6", "6* 7*"]) assert.throws(() => read(never), ChatError, never);
});

test("fits: compares what's shown, and needs the fact to be known", () => {
  const facts = { stars: 6.496, bpm: 199.6, length: 120.4, ar: 9.666, od: 8, cs: 4 };
  assert.ok(fits({}, {}));
  assert.ok(fits(read("stars=6.5 bpm=200 length<=2:00 ar>=9.67 ar<=9.67"), facts));
  assert.ok(!fits(read("stars<6.5"), facts));
  assert.ok(!fits(read("bpm>200"), facts));
  assert.ok(!fits(read("od>8"), facts));
  assert.ok(!fits(read("bpm>100"), { stars: 6 }));
});

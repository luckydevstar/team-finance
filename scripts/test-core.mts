/**
 * The pure parts: the split preview (which must agree with the database's),
 * money on screen, and month arithmetic. `npm run test:core`.
 */
import assert from "node:assert/strict";

import { money, signedMoney, splitEvenly } from "../src/lib/money";
import { fileSize, screenshotBase, screenshotNames } from "../src/lib/screenshots";
import { currentMonth, monthKey, monthLabel, monthOf, monthRange, monthSpan, parseMonth, shiftMonth } from "../src/lib/month";

let passed = 0;
const check = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
};

console.log("split");
check("an even split is even", () => assert.deepEqual(splitEvenly(90, 3), [30, 30, 30]));
check("odd cents go to the first members, as the schema does", () =>
  assert.deepEqual(splitEvenly(100, 3), [33.34, 33.33, 33.33]),
);
check("the parts always add up to the whole", () => {
  for (const [amount, count] of [[233.8, 14], [0.05, 3], [1234.56, 7], [10, 6]] as const) {
    const cents = splitEvenly(amount, count).reduce((s, v) => s + Math.round(v * 100), 0);
    assert.equal(cents, Math.round(amount * 100));
  }
});
check("$233.80 between 14 is $16.70 each", () => assert.ok(splitEvenly(233.8, 14).every((v) => v === 16.7)));
check("nothing to split, nothing back", () => {
  assert.deepEqual(splitEvenly(0, 3), []);
  assert.deepEqual(splitEvenly(10, 0), []);
});

console.log("money");
check("dollars with cents and separators", () => assert.equal(money(3476.57), "$3,476.57"));
check("losses with a real minus sign", () => assert.equal(money(-16.7), "−$16.70"));
check("gains signed", () => assert.equal(signedMoney(91841.18), "+$91,841.18"));

console.log("months: the 20th to the 19th, as finance_period() in the schema");
check("Oct 19 is October", () => assert.deepEqual(monthOf("2026-10-19"), { year: 2026, month: 10 }));
check("Oct 20 is November", () => assert.deepEqual(monthOf("2026-10-20"), { year: 2026, month: 11 }));
check("Dec 20 is next January", () => assert.deepEqual(monthOf("2026-12-20"), { year: 2027, month: 1 }));
check("November runs Oct 20 to Nov 19", () => {
  assert.deepEqual(monthRange({ year: 2026, month: 11 }), { from: "2026-10-20", to: "2026-11-20", last: "2026-11-19" });
  assert.equal(monthSpan({ year: 2026, month: 11 }), "Oct 20 – Nov 19");
});
check("January runs Dec 20 to Jan 19", () =>
  assert.deepEqual(monthRange({ year: 2027, month: 1 }), { from: "2026-12-20", to: "2027-01-20", last: "2027-01-19" }),
);
check("today counts by New York's calendar", () => {
  // 03:00 UTC on Oct 20 is still Oct 19 in New York: October.
  assert.deepEqual(currentMonth(new Date("2026-10-20T03:00:00Z")), { year: 2026, month: 10 });
  // Noon on Oct 23 is November's.
  assert.deepEqual(currentMonth(new Date("2026-10-23T16:00:00Z")), { year: 2026, month: 11 });
});
check("reads 2026-10, refuses anything else", () => {
  assert.deepEqual(parseMonth("2026-10"), { year: 2026, month: 10 });
  for (const bad of ["2026-13", "2026-1", "26-10", "", null, "2026-10-01"]) assert.equal(parseMonth(bad), null);
});
check("steps across a year", () => {
  assert.deepEqual(shiftMonth({ year: 2026, month: 12 }, 1), { year: 2027, month: 1 });
  assert.deepEqual(shiftMonth({ year: 2026, month: 1 }, -1), { year: 2025, month: 12 });
});
check("keys and labels", () => {
  assert.equal(monthKey({ year: 2026, month: 3 }), "2026-03");
  assert.equal(monthLabel({ year: 2026, month: 11 }), "November 2026");
});

console.log("screenshot names: the note, as a file name");
check("words to lowercase, joined by hyphens", () =>
  assert.equal(screenshotBase("IPRoyal proxies — Nov", "2026-11-03"), "iproyal-proxies-nov"),
);
check("apostrophes vanish, & reads as and, punctuation goes", () =>
  assert.equal(screenshotBase("Client's payment (Upwork) & fees!", "2026-11-03"), "clients-payment-upwork-and-fees"),
);
check("accents drop, the letters stay", () => assert.equal(screenshotBase("Café Zoë", "2026-11-03"), "cafe-zoe"));
check("no note, or nothing usable, names it for its date", () => {
  assert.equal(screenshotBase(null, "2026-11-03"), "transaction-2026-11-03");
  assert.equal(screenshotBase("  ——  ", "2026-11-03"), "transaction-2026-11-03");
  assert.equal(screenshotBase("日本語", "2026-11-03"), "transaction-2026-11-03");
});
check("a long note is cut at a word, 80 at most", () => {
  const base = screenshotBase("monthly payment for the residential proxies used across every profile this november and december", "2026-11-03");
  assert.ok(base.length <= 80, base);
  assert.ok(!base.endsWith("-"));
  assert.equal(base, "monthly-payment-for-the-residential-proxies-used-across-every-profile-this");
});
check("one screenshot keeps the name; several are numbered in order", () => {
  assert.deepEqual(screenshotNames([{ base: "proxies", type: "image/png" }]), ["proxies.png"]);
  assert.deepEqual(
    screenshotNames([
      { base: "proxies", type: "image/png" },
      { base: "proxies", type: "image/jpeg" },
      { base: "upwork", type: "image/webp" },
    ]),
    ["proxies-1.png", "proxies-2.jpg", "upwork.webp"],
  );
});
check("names never collide, even with a note that ends in a number", () => {
  const names = screenshotNames([
    { base: "proxy-1", type: "image/png" },
    { base: "proxy", type: "image/png" },
    { base: "proxy", type: "image/png" },
  ]);
  assert.equal(new Set(names).size, 3);
  assert.deepEqual(names, ["proxy-1.png", "proxy-1-2.png", "proxy-2.png"]);
});
check("sizes read as KB and MB", () => {
  assert.equal(fileSize(830 * 1024), "830 KB");
  assert.equal(fileSize(2.4 * 1024 * 1024), "2.4 MB");
});

console.log(`\n✓ ${passed} checks passed`);

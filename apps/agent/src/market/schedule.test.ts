import { strict as assert } from "node:assert";
import test from "node:test";
import { isOpen, nextTransition, parseSchedule, weekWindows, withHours } from "./schedule.js";

// Pyth's published schedule for US stocks: regular hours, Christmas closed, Christmas Eve and the day after Thanksgiving short.
const PYTH = parseSchedule("America/New_York;0930-1600,0930-1600,0930-1600,0930-1600,0930-1600,C,C;1126/C,1127/0930-1300,1224/0930-1300,1225/C");
const at = (iso: string) => new Date(iso); // New York is UTC-5 in December

test("23x5: Sunday 9 PM to Friday 8 PM, with a one-hour pause every evening", () => {
  const s = withHours(PYTH, "23x5");
  assert.equal(isOpen(s, at("2026-12-07T01:59:00Z")), false, "Sunday 8:59 PM");
  assert.equal(isOpen(s, at("2026-12-07T02:00:00Z")), true, "Sunday 9:00 PM");
  assert.equal(isOpen(s, at("2026-12-07T08:30:00Z")), true, "Monday 3:30 AM, overnight");
  assert.equal(isOpen(s, at("2026-12-08T01:30:00Z")), false, "Monday 8:30 PM, the daily pause");
  assert.equal(isOpen(s, at("2026-12-08T02:30:00Z")), true, "Monday 9:30 PM, Tuesday's overnight session");
  assert.equal(isOpen(s, at("2026-12-12T00:59:00Z")), true, "Friday 7:59 PM");
  assert.equal(isOpen(s, at("2026-12-12T02:30:00Z")), false, "Friday 9:30 PM: no session before Saturday");
  assert.equal(isOpen(s, at("2026-12-12T18:00:00Z")), false, "Saturday");
  const week = weekWindows(s, at("2026-12-09T12:00:00Z"));
  const hours = week.windows.reduce((h, w) => h + (Date.parse(w.end) - Date.parse(w.start)) / 3_600_000, 0);
  assert.equal(hours, 115);
});

test("23x5 around holidays: no overnight session into a closed day, early close at 5 PM", () => {
  const s = withHours(PYTH, "23x5");
  assert.equal(isOpen(s, at("2026-12-24T21:00:00Z")), true, "Christmas Eve 4 PM, after the early close but before 5 PM");
  assert.equal(isOpen(s, at("2026-12-24T22:30:00Z")), false, "Christmas Eve 5:30 PM");
  assert.equal(isOpen(s, at("2026-12-25T03:00:00Z")), false, "Christmas Eve 10 PM: Christmas is closed");
  assert.equal(isOpen(s, at("2026-12-26T03:00:00Z")), false, "Christmas 10 PM, a Friday: Saturday doesn't trade");
  assert.equal(isOpen(s, at("2026-12-28T02:00:00Z")), true, "Sunday 9 PM");
});

test("extended: 4 AM to 8 PM on trading days; the next change is Monday 4 AM", () => {
  const s = withHours(PYTH, "extended");
  assert.equal(isOpen(s, at("2026-12-07T08:59:00Z")), false, "Monday 3:59 AM");
  assert.equal(isOpen(s, at("2026-12-07T09:00:00Z")), true, "Monday 4:00 AM");
  assert.equal(isOpen(s, at("2026-12-08T00:59:00Z")), true, "Monday 7:59 PM");
  assert.equal(isOpen(s, at("2026-12-08T01:00:00Z")), false, "Monday 8:00 PM");
  assert.deepEqual(nextTransition(s, at("2026-12-06T12:00:00Z")), { at: at("2026-12-07T09:00:00Z"), opens: true });
});

test("regular hours are unchanged by default", () => {
  assert.equal(isOpen(PYTH, at("2026-12-07T14:29:00Z")), false);
  assert.equal(isOpen(PYTH, at("2026-12-07T14:30:00Z")), true);
});

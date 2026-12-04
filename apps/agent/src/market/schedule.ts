/**
 * Parses Pyth's published market-hours schedule, e.g.
 *   "America/New_York;0930-1600,0930-1600,0930-1600,0930-1600,0930-1600,C,C;1126/C,1127/0930-1300"
 * Weekly entries run Mon..Sun. Holiday overrides are MMDD/<hours|C>. "O" means open all day.
 * Reading the feed's own schedule (rather than hard-coding weekdays) keeps the desk honest
 * if venues change hours mid-week.
 */
export type Window = { start: number; end: number }; // minutes since local midnight
export type DaySpec = Window[] | "closed" | "open";

export interface Schedule {
  tz: string;
  weekly: DaySpec[]; // index 0 = Monday
  holidays: Map<string, DaySpec>; // "MMDD"
  raw: string;
}

function parseDay(s: string): DaySpec {
  const t = s.trim();
  if (t === "C") return "closed";
  if (t === "O") return "open";
  return t.split("&").map((w) => {
    const [a, b] = w.split("-");
    const toMin = (x: string) => Number(x.slice(0, 2)) * 60 + Number(x.slice(2, 4));
    return { start: toMin(a!), end: b === "2400" ? 1440 : toMin(b!) };
  });
}

export function parseSchedule(raw: string): Schedule {
  const [tz, weekly, holidays = ""] = raw.split(";");
  const days = weekly!.split(",").map(parseDay);
  const hol = new Map<string, DaySpec>();
  for (const h of holidays.split(",").filter(Boolean)) {
    const [mmdd, spec] = h.split("/");
    hol.set(mmdd!, parseDay(spec!));
  }
  return { tz: tz!, weekly: days, holidays: hol, raw };
}

/** Local wall-clock parts in the schedule's timezone. */
const fmtCache = new Map<string, Intl.DateTimeFormat>();
function formatter(tz: string) {
  let f = fmtCache.get(tz);
  if (f) return f;
  f = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    weekday: "short",
    hourCycle: "h23",
  });
  fmtCache.set(tz, f);
  return f;
}

function localParts(date: Date, tz: string) {
  const f = formatter(tz);
  const p = Object.fromEntries(f.formatToParts(date).map((x) => [x.type, x.value]));
  const dow = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(p.weekday!);
  return { mmdd: `${p.month}${p.day}`, dow, minutes: Number(p.hour) * 60 + Number(p.minute) };
}

function specFor(s: Schedule, date: Date): DaySpec {
  const { mmdd, dow } = localParts(date, s.tz);
  return s.holidays.get(mmdd) ?? s.weekly[dow]!;
}

export function isOpen(s: Schedule, date = new Date()): boolean {
  const spec = specFor(s, date);
  if (spec === "closed") return false;
  if (spec === "open") return true;
  const { minutes } = localParts(date, s.tz);
  return spec.some((w) => minutes >= w.start && minutes < w.end);
}

/** Scans forward minute-by-minute (bounded to 8 days) for the next state flip. */
export function nextTransition(s: Schedule, from = new Date()): { at: Date; opens: boolean } | null {
  const start = isOpen(s, from);
  const t = new Date(Math.ceil(from.getTime() / 60000) * 60000);
  for (let i = 0; i < 8 * 1440; i++) {
    t.setTime(t.getTime() + 60000);
    if (isOpen(s, t) !== start) return { at: new Date(t), opens: !start };
  }
  return null;
}

/** True if this local date has shortened hours (e.g. day after Thanksgiving). */
export function isHalfDay(s: Schedule, date = new Date()): boolean {
  const { mmdd } = localParts(date, s.tz);
  const h = s.holidays.get(mmdd);
  return Array.isArray(h) && h.some((w) => w.end < 16 * 60);
}

/** Open windows for the calendar week (Mon 00:00 → Mon 00:00, schedule timezone) containing `now`. */
export function weekWindows(s: Schedule, now = new Date()) {
  const { dow, minutes } = localParts(now, s.tz);
  const start = new Date(Math.floor(now.getTime() / 60000) * 60000 - (dow * 1440 + minutes) * 60000);
  const end = new Date(start.getTime() + 7 * 86400000);
  const windows: { start: string; end: string }[] = [];
  let openAt: Date | null = null;
  for (let t = start.getTime(); t <= end.getTime(); t += 5 * 60000) {
    const d = new Date(t);
    const o = t < end.getTime() && isOpen(s, d);
    if (o && !openAt) openAt = d;
    if (!o && openAt) {
      windows.push({ start: openAt.toISOString(), end: d.toISOString() });
      openAt = null;
    }
  }
  return { weekStart: start.toISOString(), weekEnd: end.toISOString(), windows };
}

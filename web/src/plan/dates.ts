// Dates as "YYYY-MM-DD" and as local midnights, and the Swedish calendar.

/** Milliseconds per day, for differences between midnights. Round them, as days with a clock change are an hour off. */
const DAY_MS = 86_400_000;

export const daysInMonth = (year: number, month: number): number => new Date(year, month, 0).getDate();

export const monthName = (month: number): string => ["jan", "feb", "mar", "apr", "maj", "jun", "jul", "aug", "sep", "okt", "nov", "dec"][month - 1]!;

/**
 * Reads a date, if it's one that a plan can be about. A date field passes by
 * years such as 0002 while someone types, and a plan from there has no end.
 */
export function parseDate(text: string | null | undefined): Date | undefined {
  const [, y, m, d] = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text ?? "") ?? [];
  if (!y || !isPlanYear(Number(y))) return undefined;
  const date = new Date(Number(y), Number(m) - 1, Number(d));
  return toYMD(date) === text ? date : undefined;
}

export const isPlanYear = (year: number): boolean => Number.isInteger(year) && year >= 1990 && year <= 2100;

export function toYMD(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function addDays(d: Date, n: number): Date {
  const out = new Date(d);
  out.setDate(out.getDate() + n);
  return out;
}

export function addMonths(d: Date, n: number): Date {
  const out = new Date(d);
  out.setMonth(out.getMonth() + n);
  return out;
}

export function addYears(d: Date, n: number): Date {
  const out = new Date(d);
  out.setFullYear(out.getFullYear() + n);
  return out;
}

export function mondayOf(d: Date): Date {
  return addDays(new Date(d.getFullYear(), d.getMonth(), d.getDate()), -((d.getDay() + 6) % 7));
}

export const isWeekday = (d: Date): boolean => d.getDay() >= 1 && d.getDay() <= 5;

/** How many days there are from one to the other, both included. */
export const daysBetween = (first: Date, last: Date): number => Math.max(0, Math.round((last.getTime() - first.getTime()) / DAY_MS) + 1);

export function isoWeek(date: Date): { week: number; year: number } {
  const thursday = addDays(mondayOf(date), 3);
  const first = mondayOf(new Date(thursday.getFullYear(), 0, 4));
  return { week: 1 + Math.floor((daysBetween(first, thursday) - 1) / 7), year: thursday.getFullYear() };
}

/** The weeks of a year from Monday to Sunday, without the days of other years. */
export function weekRows(year: number): { week: number; days: (string | undefined)[] }[] {
  const rows = [];
  const last = new Date(year, 11, 31);
  for (let monday = mondayOf(new Date(year, 0, 1)); monday <= last; monday = addDays(monday, 7)) {
    const days = [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(monday, i)).map((d) => (d.getFullYear() === year ? toYMD(d) : undefined));
    rows.push({ week: isoWeek(monday).week, days });
  }
  return rows;
}

function easterSunday(y: number): Date {
  const a = y % 19;
  const b = Math.floor(y / 100);
  const c = y % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  return new Date(y, month - 1, ((h + l - 7 * m + 114) % 31) + 1);
}

const saturdayFrom = (d: Date): Date => addDays(d, 6 - d.getDay());

const holidayCache = new Map<number, Map<string, string>>();

/** Public holidays, and the eves that most people have off, by date. */
export function holidays(y: number): Map<string, string> {
  const known = holidayCache.get(y);
  if (known) return known;
  const easter = easterSunday(y);
  const midsummer = saturdayFrom(new Date(y, 5, 20));
  const all: [Date, string][] = [
    [new Date(y, 0, 1), "Nyårsdagen"],
    [new Date(y, 0, 6), "Trettondedag jul"],
    [addDays(easter, -2), "Långfredagen"],
    [addDays(easter, -1), "Påskafton"],
    [easter, "Påskdagen"],
    [addDays(easter, 1), "Annandag påsk"],
    [new Date(y, 4, 1), "Första maj"],
    [addDays(easter, 39), "Kristi himmelsfärdsdag"],
    [addDays(easter, 49), "Pingstdagen"],
    [new Date(y, 5, 6), "Nationaldagen"],
    [addDays(midsummer, -1), "Midsommarafton"],
    [midsummer, "Midsommardagen"],
    [saturdayFrom(new Date(y, 9, 31)), "Alla helgons dag"],
    [new Date(y, 11, 24), "Julafton"],
    [new Date(y, 11, 25), "Juldagen"],
    [new Date(y, 11, 26), "Annandag jul"],
    [new Date(y, 11, 31), "Nyårsafton"],
  ];
  const out = new Map<string, string>();
  for (const [date, name] of all) if (!out.has(toYMD(date))) out.set(toYMD(date), name);
  holidayCache.set(y, out);
  return out;
}

// The rules of föräldrapenning, for the two guardians of a child that lives in
// Sweden. They come from chapter 12 of socialförsäkringsbalken (SFB) and from
// Försäkringskassan, and were checked in December 2026. When one changes,
// change it here, in calc.ts and on the screen that explains them,
// web/src/screens/Rules.tsx.

/** Kronor for a full day on sjukpenningnivå at least, which the law calls grundnivå: SFB 12:23. */
export const LEAST_SJUK = 250;
/** Kronor for a full day on lägstanivå: SFB 12:24. */
export const LAGSTA = 180;

/** Prisbasbelopp by year: SFS 2026:1779 for 2027. Later years go by the last one known. */
const PRISBASBELOPP: Record<number, number> = { 2024: 57_300, 2025: 58_800, 2026: 59_200, 2027: 59_600 };
const KNOWN = Object.keys(PRISBASBELOPP).map(Number);
export const LAST_KNOWN_YEAR = Math.max(...KNOWN);

/** The most income per year that counts: ten prisbasbelopp, SFB 12:26. */
export const maxSgi = (year: number): number => 10 * PRISBASBELOPP[Math.min(LAST_KNOWN_YEAR, Math.max(Math.min(...KNOWN), year))]!;

/** Kronor for a full day on sjukpenningnivå: 80 % of 97 % of the income, by the day. */
export function dailyRate(monthlySalary: number, year: number): number {
  const sgi = Math.min(monthlySalary * 12, maxSgi(year));
  return Math.max(LEAST_SJUK, Math.round((sgi * 0.97 * 0.8) / 365));
}

/** Days to share for children born together. The first extra child adds days on both levels, others only on sjukpenningnivå: SFB 12:12, 12:42 and 12:45. */
export function daysFor(births: number): { sjuk: number; lagsta: number } {
  if (births <= 1) return { sjuk: 390, lagsta: 90 };
  return { sjuk: 480 + 180 * (births - 2), lagsta: 180 };
}

/** Days on sjukpenningnivå that a parent can't give to the other: SFB 12:17. Fewer for children born before 2016. */
export const reservedFor = (birthYear: number): number => (birthYear < 2016 ? 60 : 90);

/** That many days for a child come on sjukpenningnivå before any on lägstanivå: SFB 12:35. */
export const SJUK_FIRST = 180;

/** The most days left to use from the fourth birthday on: SFB 12:12. */
export const saveable = (births: number): number => 96 + 36 * (Math.max(1, births) - 1);
export const SAVE_UNTIL_AGE = 4;
/** Days can be used until this birthday, or somewhat later until the child has finished fifth grade: SFB 12:13. */
export const LAST_AGE = 12;

/** Days that both parents take for the same child: SFB 12:4 a. */
export const DOUBLE_DAYS = 60;
export const DOUBLE_UNTIL_MONTHS = 15;

/** How early leave can begin before the birth. */
export const DAYS_BEFORE_BIRTH = 60;

/** Free time up to this long, in days, needs a day of leave next to it: SFB 12:11. */
export const SHORT_FREE_TIME = 4;

/** Days a week that protect the SGI once a child is one year old. */
export const DAYS_FOR_SGI = 5;

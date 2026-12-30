// Skatteverket's open data: tax rates by municipality and parish, and the
// monthly tax tables. The browser reads it straight from them, as it says
// nothing about the user but which table they need, and keeps it for a week.

const RATES = "https://skatteverket.entryscape.net/rowstore/dataset/c67b320b-ffee-4876-b073-dd9236cd2a99";
const TABLES = "https://skatteverket.entryscape.net/rowstore/dataset/88320397-5c32-4c16-ae79-d36d95b17b95";
const WEEK_MS = 7 * 24 * 3600_000;
const PAGE = 500;

/**
 * Rows of a tax table by monthly income. Column 1 has the tax on salaries, and
 * column 5 that on benefits such as föräldrapenning, which don't give the tax
 * credit for work, jobbskatteavdrag.
 */
export type TaxTable = { from: number; to: number; col1: number; col5: number }[];

/** By municipality, its parishes with their rates, with and without the church's fee. */
export type Rates = Record<string, { forsamling: string; inkl: number; exkl: number }[]>;

export interface TaxHome {
  kommun: string;
  forsamling: string;
  churchTax: boolean;
}

function lookUp(monthly: number, table: TaxTable, column: "col1" | "col5"): number {
  const amount = Math.round(monthly);
  if (amount <= 0 || table.length === 0) return 0;
  const row = table.findLast((r) => r.from <= amount) ?? table[0]!;
  // For high incomes, the tables say how many percent.
  return row.from > 80_000 && row[column] < 100 ? Math.trunc((amount * row[column]) / 100) : row[column];
}

/**
 * About what a month's income costs in tax in the end. Income is taxed
 * together, whoever pays it out, but only the part from work gives credit. What
 * Försäkringskassan deducts each month may differ, often a flat 30 %.
 */
export function taxOn(work: number, benefit: number, table: TaxTable): number {
  const credit = lookUp(work, table, "col5") - lookUp(work, table, "col1");
  return Math.max(0, lookUp(work + benefit, table, "col5") - credit);
}

/** The number of the table for a rate. Half a percent goes down. */
export function tableNumber(rates: Rates, home: TaxHome): number | undefined {
  const parish = rates[home.kommun]?.find((f) => f.forsamling === home.forsamling);
  return parish && Math.ceil(Number(((home.churchTax ? parish.inkl : parish.exkl) - 0.5).toFixed(3)));
}

/** What has been read so far. Reads more when asked for something that's missing. */
export class TaxData {
  rates: Rates | undefined;
  failed = false;
  /** Goes up with every change. */
  version = 0;
  /** The year that the rates are for. */
  year = 0;
  private readonly tables = new Map<number, TaxTable>();
  private readonly loading = new Set<string>();
  private readonly listeners = new Set<() => void>();

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** The table for where someone lives, once it's here. */
  tableFor(home: TaxHome): { number?: number | undefined; table?: TaxTable | undefined } {
    const number = this.rates && home.kommun ? tableNumber(this.rates, home) : undefined;
    return number === undefined ? {} : { number, table: this.tables.get(number) };
  }

  /** Reads what these need. */
  async load(homes: TaxHome[]): Promise<void> {
    await this.once("rates", async () => {
      if (this.rates) return;
      // A new year's rates come in December, but may take longer to get here.
      for (const year of [new Date().getFullYear(), new Date().getFullYear() - 1]) {
        const rates = await cached(`kommuner_${year}`, () => readRates(year));
        if (Object.keys(rates).length === 0) continue;
        this.year = year;
        this.rates = rates;
        return;
      }
      throw new Error("Skatteverket has no rates");
    });
    for (const home of homes) {
      const { number, table } = this.tableFor(home);
      if (number !== undefined && !table) {
        void this.once(`table ${number}`, async () => void this.tables.set(number, await cached(`tabell5_${this.year}_${number}`, () => readTable(this.year, number))));
      }
    }
  }

  private async once(name: string, read: () => Promise<void>): Promise<void> {
    if (this.loading.has(name)) return;
    const before = this.rates;
    this.loading.add(name);
    try {
      await read();
      if (name === "rates" && before === this.rates && !this.failed) return; // nothing new
      this.failed = false;
    } catch (err) {
      if (!(err instanceof TypeError)) console.error("tax data", err); // fetch reports being offline as a TypeError
      this.failed = true;
    } finally {
      this.loading.delete(name);
    }
    this.version++;
    for (const listener of [...this.listeners]) listener();
  }
}

export const taxData = new TaxData();

async function cached<T>(name: string, read: () => Promise<T>): Promise<T> {
  const key = `skv_${name}`;
  let old: { ts: number; data: T } | undefined;
  try {
    old = JSON.parse(localStorage.getItem(key) ?? "null") ?? undefined;
  } catch {
    // Not ours, or broken. It's read again.
  }
  if (old && Date.now() - old.ts < WEEK_MS) return old.data;
  try {
    const data = await read();
    if (Object.keys(data as object).length === 0) return data; // not out yet
    try {
      localStorage.setItem(key, JSON.stringify({ ts: Date.now(), data }));
    } catch {
      // No space left. It works without.
    }
    return data;
  } catch (err) {
    if (old) return old.data; // better than nothing while offline
    throw err;
  }
}

async function readAll(url: string, params: Record<string, string>): Promise<Record<string, string>[]> {
  const all: Record<string, string>[] = [];
  for (;;) {
    const query = new URLSearchParams({ ...params, _limit: `${PAGE}`, _offset: `${all.length}` });
    const res = await fetch(`${url}?${query}`, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`Skatteverket: ${res.status}`);
    const { results, resultCount } = (await res.json()) as { results: Record<string, string>[]; resultCount: number };
    all.push(...results);
    if (all.length >= resultCount || results.length < PAGE) return all;
  }
}

async function readRates(year: number): Promise<Rates> {
  const rates: Rates = {};
  for (const r of await readAll(RATES, { år: `${year}` })) {
    (rates[r["kommun"]!] ??= []).push({
      forsamling: r["församling"]!,
      inkl: parseFloat(r["summa, inkl. kyrkoavgift"]!),
      exkl: parseFloat(r["summa, exkl. kyrkoavgift"]!),
    });
  }
  return rates;
}

async function readTable(year: number, number: number): Promise<TaxTable> {
  const rows = await readAll(TABLES, { år: `${year}`, tabellnr: `${number}` });
  const whole = (text: string | undefined, otherwise: number) => {
    const n = parseInt(text ?? "", 10);
    return Number.isNaN(n) ? otherwise : n;
  };
  const table = rows
    // There are tables for two weeks as well, 14B, next to those for a month, 30B and 30%.
    .filter((r) => !r["antal dgr"]?.startsWith("14"))
    .map((r) => ({ from: whole(r["inkomst fr.o.m."], 0), to: whole(r["inkomst t.o.m."], Number.MAX_SAFE_INTEGER), col1: whole(r["kolumn 1"], 0), col5: whole(r["kolumn 5"], 0) }))
    .sort((a, b) => a.from - b.from);
  if (table.length === 0) throw new Error(`Skatteverket has no table ${number}`);
  return table;
}

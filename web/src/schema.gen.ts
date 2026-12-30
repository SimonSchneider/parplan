// Code generated from internal/schema by `make generate`. DO NOT EDIT.

export interface Types {
  plan: {
    name: string;
    stateDate: string;
    fixedUntil: string;
  };
  parent: {
    parent: number | null;
    name: string;
    salary: number | null;
    kommun: string;
    forsamling: string;
    churchTax: boolean;
  };
  child: {
    name: string;
    birthDate: string;
    births: number | null;
    preschoolDate: string;
    usedSjuk0: number | null;
    usedLagsta0: number | null;
    usedSjuk1: number | null;
    usedLagsta1: number | null;
    stateSjuk0: number | null;
    stateLagsta0: number | null;
    stateSjuk1: number | null;
    stateLagsta1: number | null;
    stateDouble: number | null;
    stateSince4: number | null;
    createdAt: number | null;
  };
  topup: {
    parent: number | null;
    child: string | null;
    pct: number | null;
    months: number | null;
    stateMonths: number | null;
    createdAt: number | null;
  };
  rule: {
    parent: number | null;
    child: string | null;
    start: string;
    end: string;
    daysPerWeek: number | null;
    rest: string;
    createdAt: number | null;
  };
  yearGoal: {
    child: string | null;
    year: number | null;
    days: number | null;
    createdAt: number | null;
  };
  day: {
    date: string;
    parent: number | null;
    vacation: boolean;
    leave: string;
    rest: string;
  };
}

export type TypeName = keyof Types;

export type RootTypeName = | "plan";

/** Values of fields that were never written, or were set to null. */
export const defaults: { [T in TypeName]: Types[T] } = {
  plan: { name: "", stateDate: "", fixedUntil: "" },
  parent: { parent: null, name: "", salary: null, kommun: "", forsamling: "", churchTax: false },
  child: { name: "", birthDate: "", births: null, preschoolDate: "", usedSjuk0: null, usedLagsta0: null, usedSjuk1: null, usedLagsta1: null, stateSjuk0: null, stateLagsta0: null, stateSjuk1: null, stateLagsta1: null, stateDouble: null, stateSince4: null, createdAt: null },
  topup: { parent: null, child: null, pct: null, months: null, stateMonths: null, createdAt: null },
  rule: { parent: null, child: null, start: "", end: "", daysPerWeek: null, rest: "", createdAt: null },
  yearGoal: { child: null, year: null, days: null, createdAt: null },
  day: { date: "", parent: null, vacation: false, leave: "", rest: "" },
};

/** Longest value the server accepts, for use as an input's maxLength. */
export const maxLength = {
  plan: { name: 100, stateDate: 10, fixedUntil: 10 },
  parent: { name: 100, kommun: 100, forsamling: 100 },
  child: { name: 100, birthDate: 10, preschoolDate: 10 },
  topup: { },
  rule: { start: 10, end: 10, rest: 10 },
  yearGoal: { },
  day: { date: 10, leave: 64, rest: 10 },
} as const;

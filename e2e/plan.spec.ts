import { expect, test } from "@playwright/test";
import { addPeriod, newPlan, synced } from "./helpers.ts";

test("a plan is made, checked and changed without an account", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /plan/i }).first().click();
  await newPlan(page);
  await addPeriod(page, "Kim", "2027-01-04", "2027-08-31");
  // The next one goes on where that ended, with the other parent.
  await page.getByRole("button", { name: "Lägg till", exact: true }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByLabel("Första dagen")).toHaveValue("2027-09-01");
  await expect(sheet.getByRole("radio", { name: "Robin" })).toBeChecked();
  await sheet.getByLabel("Sista dagen").fill("2027-08-01");
  await sheet.getByRole("button", { name: /^Lägg till/ }).click();
  await expect(sheet.getByRole("alert")).toHaveText("Sista dagen är före den första.");
  await sheet.getByLabel("Sista dagen").fill("2028-02-29");
  await sheet.getByRole("button", { name: /^Lägg till/ }).click();
  // From January to August, and from September to February.
  await expect(page.locator(".tiles strong")).toHaveText(["240", "182", "58"]);
  await expect(page.getByText("Inget bryter mot reglerna")).toBeVisible();

  // Everything is on the device.
  await synced(page, 6);
  await page.context().setOffline(true);
  await page.goto("about:blank");
  await page.context().setOffline(false);
  await page.goto("/");
  await expect(page.locator(".tiles strong")).toHaveText(["240", "182", "58"]);

  await page.getByRole("button", { name: /^Robin med Ada/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Ta bort" }).click();
  await expect(page.locator(".tiles strong")).toHaveText(["240", "0", "240"]);
  await page.getByRole("button", { name: "Ångra" }).click();
  await expect(page.locator(".tiles strong")).toHaveText(["240", "182", "58"]);
});

test("it warns when a plan breaks the rules", async ({ page }) => {
  await newPlan(page);
  await addPeriod(page, "Kim", "2027-01-04", "2027-06-30");
  await addPeriod(page, "Robin", "2027-02-01", "2027-05-31");
  await expect(page.getByRole("region", { name: "Kontroll mot reglerna" }).getByText(/60/).first()).toBeVisible();
  await expect(page.getByText("Inget bryter mot reglerna")).toBeHidden();
  await page.getByRole("link", { name: "Så räknar vi" }).click();
  await expect(page.getByRole("row", { name: /Mest per dag/ })).toContainText("1 267 kr");
});

test("a plan counts from what was used on a date", async ({ page }) => {
  await newPlan(page);
  await addPeriod(page, "Kim", "2027-01-04", "2027-02-28");
  await addPeriod(page, "Kim", "2027-03-01", "2027-03-31");
  const tab = (name: string) => page.getByRole("navigation").getByRole("link", { name });
  await tab("Dagar").click();
  await page.getByRole("button", { name: "Ange nuläget" }).click();
  const sheet = page.getByRole("dialog");
  await sheet.getByLabel("Räkna från och med").fill("2027-03-11");
  // It starts from what the plan says: 56 days until March, and 10 of March.
  await expect(sheet.getByLabel("Kim, sjukpenningnivå")).toHaveValue("66");
  await sheet.getByLabel("Kim, sjukpenningnivå").fill("400");
  await sheet.getByRole("button", { name: "Spara" }).click();
  await expect(sheet.getByRole("alert")).toContainText("från 0 till 300");
  await sheet.getByLabel("Kim, sjukpenningnivå").fill("70");
  await sheet.getByLabel("Robin, sjukpenningnivå").fill("12");
  await sheet.getByLabel("Robin, sjukpenningnivå").press("Enter");
  await expect(sheet).toBeHidden();
  await expect(page.getByRole("region", { name: "Nuläge" }).getByRole("row", { name: /^Sjukpenningnivå/ })).toContainText(/70.*12/);

  // An employer's top-up has months of its own.
  await tab("Familj").click();
  await page.getByRole("region", { name: "Kim", exact: true }).getByRole("button", { name: "Lägg till" }).click();
  await tab("Dagar").click();
  await page.getByRole("button", { name: "Ändra" }).click();
  await expect(sheet.getByLabel("Kim, föräldralön 10 %")).toHaveValue("2"); // January and February
  await sheet.getByLabel("Kim, föräldralön 10 %").fill("6");
  await sheet.getByRole("button", { name: "Spara" }).click();
  await expect(page.getByRole("region", { name: "Nuläge" }).getByRole("row", { name: /^Föräldralön/ })).toContainText("6");
  await tab("Inkomst").click();
  await page.getByRole("button", { name: /^mar/ }).click();
  await expect(page.getByRole("row", { name: /^Dagar med/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /^Föräldralön/ })).toBeHidden(); // all six are used

  // 21 days of March are left to count.
  await tab("Plan").click();
  await expect(page.locator(".tiles strong")).toHaveText(["21", "0", `${480 - 70 - 12 - 21}`]);
  await expect(page.getByRole("button", { name: /^Kim med Ada/ })).toHaveCount(1);
  await page.getByText(/^1 period före/).click();
  await expect(page.getByRole("button", { name: /^Kim med Ada/ })).toHaveCount(2);

  await tab("Dagar").click();
  await page.getByRole("button", { name: "Ändra" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Ta bort" }).click();
  await tab("Plan").click();
  await expect(page.locator(".tiles strong")).toHaveText(["87", "0", "393"]);
});

test("the days per year show what they're for", async ({ page }) => {
  await newPlan(page);
  await addPeriod(page, "Kim", "2027-01-04", "2027-08-31");
  await page.getByRole("navigation").getByRole("link", { name: "Dagar" }).click();
  // 480 - 240 in the plan - 96 that can be saved.
  const split = page.locator(".split dl > div");
  await expect(split).toHaveText([/^I planen240$/, /^Förslag före 4-årsdagen, januari 2031.*144$/, /^Förslag därefter, till januari 2039.*96$/]);
  const year = (n: number) => page.locator(".years > li").filter({ hasText: new RegExp(`^${n}`) });
  await expect(year(2027)).toContainText("Ada, i planen: 240");
  await expect(year(2031)).toContainText("Ada fyller 4 i januari");
  await expect(year(2035)).toContainText("Ada, förslag efter 4 år: 12");

  // The plan can be fixed for longer, until there's no time for some days.
  await expect(year(2028)).toContainText("förslag");
  const until = page.getByLabel("Planen är klar till och med");
  await until.fill("2028-12-31");
  await until.press("Enter");
  await expect(page.getByText("Förslaget börjar 1 jan. 2029")).toBeVisible();
  await expect(year(2028)).toHaveCount(0);
  await until.fill("2031-01-31");
  await until.press("Enter");
  await expect(page.getByText("144 dagar för Ada hinner inte tas ut")).toBeVisible();
  await page.getByRole("button", { name: "Ta bort datumet" }).click();
  await expect(year(2028)).toContainText("förslag");
  await expect(page.getByText("hinner inte tas ut")).toBeHidden();
});

test("days change in the calendar by tapping, by week and by dragging", async ({ page }) => {
  await newPlan(page);
  await addPeriod(page, "Kim", "2027-02-01", "2027-02-05", 5);
  await page.getByRole("link", { name: "Kalender" }).click();
  await expect(page.getByRole("heading", { name: "2027", exact: true })).toBeVisible();
  const day = (label: RegExp) => page.getByRole("button", { name: label });
  await expect(day(/ 1 februari/)).toHaveAccessibleName(/Kim: ledig med Ada/);
  await day(/ 1 februari/).tap(); // vacation, which takes over
  await expect(day(/ 1 februari/)).toHaveAccessibleName(/Kim: semester/);
  await page.getByRole("radio", { name: "Föräldraledig" }).check();
  await page.getByRole("button", { name: "Vecka 10 i mars" }).click();
  await expect(day(/ 8 mars/)).toHaveAccessibleName(/Kim: ledig med Ada/);
  await expect(page.getByRole("row", { name: /Dagar med föräldrapenning/ })).toContainText("11");

  await page.getByRole("radio", { name: "Robin" }).check();
  await day(/ 5 april/).scrollIntoViewIfNeeded();
  await day(/ 5 april/).hover();
  await page.mouse.down();
  await day(/ 6 april/).hover();
  await day(/ 7 april/).hover();
  await page.mouse.up();
  for (const d of [/ 5 april/, / 6 april/, / 7 april/]) await expect(day(d)).toHaveAccessibleName(/Robin: ledig med Ada/);
  await expect(day(/ 8 april/)).not.toHaveAccessibleName(/Robin: ledig/);
  await page.getByRole("button", { name: "Återställ enstaka lediga dagar" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Återställ" }).click();
  await expect(day(/ 5 april/)).not.toHaveAccessibleName(/Robin/);
  await expect(day(/ 1 februari/)).toHaveAccessibleName(/Kim: semester/);
  await page.getByRole("navigation").getByRole("link", { name: "Dagar" }).click();
  await expect(page.getByRole("table", { name: "Semester per år" }).getByRole("row", { name: /april 2026 – mars 2027/ })).toContainText(/1.*0/);
});

test("the calendar tells work from being at home on the days without föräldrapenning", async ({ page }) => {
  await newPlan(page);
  await addPeriod(page, "Kim", "2027-02-01", "2027-02-14", 4);
  const tab = (name: string) => page.getByRole("navigation").getByRole("link", { name });
  const day = (label: RegExp) => page.getByRole("button", { name: label });
  await tab("Kalender").click();
  await expect(day(/ 5 februari/)).toHaveAccessibleName(/Kim: hemma obetalt/);
  await tab("Plan").click();
  await page.getByRole("button", { name: /^Kim med Ada.*Hemma övriga vardagar/ }).click();
  await page.getByRole("dialog").getByRole("radio", { name: "Jobbar" }).check();
  await page.getByRole("dialog").getByRole("button", { name: /^Spara/ }).click();
  await expect(page.getByRole("button", { name: /^Kim med Ada.*Jobbar övriga vardagar/ })).toBeVisible();
  await tab("Kalender").click();
  await expect(day(/ 5 februari/)).toHaveAccessibleName(/Kim: jobbar/);
  // One of the weeks is different.
  await page.getByRole("radio", { name: "Hemma obetalt" }).check();
  await page.getByRole("button", { name: "Vecka 6 i februari" }).click();
  await expect(day(/ 12 februari/)).toHaveAccessibleName(/Kim: hemma obetalt/);
  await expect(day(/ 11 februari/)).toHaveAccessibleName(/Kim: ledig med Ada/);
  await expect(day(/ 5 februari/)).toHaveAccessibleName(/Kim: jobbar/);
  await day(/ 12 februari/).tap();
  await expect(day(/ 12 februari/)).toHaveAccessibleName(/Kim: jobbar/);
});

test("income is after tax once both municipalities are known", async ({ page }) => {
  await page.context().route("https://skatteverket.entryscape.net/**", (route) => {
    const query = new URL(route.request().url()).searchParams;
    const year = query.get("år") ?? "";
    if (query.has("tabellnr")) {
      const results = Array.from({ length: 80 }, (_, i) => ({ år: year, "antal dgr": "30B", tabellnr: query.get("tabellnr"), "inkomst fr.o.m.": `${i * 1000 + 1}`, "inkomst t.o.m.": `${(i + 1) * 1000}`, "kolumn 1": `${i * 200}`, "kolumn 5": `${i * 260}` }));
      return route.fulfill({ json: { resultCount: 80, offset: 0, limit: 500, results } });
    }
    const results = [{ år: year, kommun: "LUND", församling: "LUNDS ÖSTRA STADSFÖRS.", "summa, inkl. kyrkoavgift": "33.50", "summa, exkl. kyrkoavgift": "32.42" }];
    return route.fulfill({ json: { resultCount: 1, offset: 0, limit: 500, results } });
  });
  const tab = (name: string) => page.getByRole("navigation").getByRole("link", { name });
  await newPlan(page);
  await addPeriod(page, "Kim", "2027-02-01", "2027-02-28");
  await tab("Inkomst").click();
  await expect(page.getByText("Beloppen är före skatt")).toBeVisible();
  // 28 days at 40 000 × 12 × 0.97 × 0.8 / 365 = 1 020, and Robin's salary.
  await page.getByRole("button", { name: /^feb/ }).click();
  await expect(page.getByRole("row", { name: /^Föräldrapenning/ }).first()).toContainText("28 560 kr");
  await tab("Familj").click();
  for (const who of ["Kim", "Robin"]) {
    const card = page.getByRole("region", { name: who, exact: true });
    await card.getByText(/^Skatt/).click();
    await card.getByLabel("Kommun").selectOption({ index: 1 });
    await expect(card.getByText(/Lönen efter skatt/)).toBeVisible();
  }
  await tab("Inkomst").click();
  await expect(page.getByText("Beloppen är före skatt")).toBeHidden();
  await page.getByRole("button", { name: /^feb/ }).click();
  // (28 560 → 28) × 260 and (35 000 → 34) × 200.
  await expect(page.getByRole("row", { name: /^Skatt/ })).toContainText(/7.280 kr.*6.800 kr/);
});

test("a link from the old planner can be opened", async ({ page }) => {
  const { default: lz } = await import("lz-string");
  const old = {
    children: [{ id: "a", name: "Ada", birthDate: "2027-01-04", usedDays: [{ sjuk: 0, lagsta: 0 }, { sjuk: 0, lagsta: 0 }] }],
    parents: [{ name: "Kim", salary: 40000, topups: [] }, { name: "Robin", salary: 35000, topups: [] }],
    rules: [{ id: "r", pi: 0, ci: "a", start: "2027-02-01", end: "2027-02-05", dpw: 5 }],
  };
  await page.goto(`/#${lz.compressToEncodedURIComponent(JSON.stringify(old))}`);
  await expect(page).toHaveURL(/\/plans\/[^/#]+$/);
  await expect(page.getByRole("button", { name: /^Kim med Ada/ })).toBeVisible();
});

test("a new version loads by itself, or is offered to someone who is busy", async ({ page }) => {
  await newPlan(page);
  await synced(page, 4);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  // The first visit gets its copy late. From now on, the app runs from it.
  await page.reload();
  await expect(page.getByRole("heading", { name: "Ledighet med Ada" })).toBeVisible();
  // Another address for the service worker is a new one for the browser, as after a deploy.
  const deploy = (version: string) => page.evaluate((v) => void navigator.serviceWorker.register(`/sw.js?${v}`), version);
  const mark = () => page.evaluate(() => void document.body.setAttribute("data-old", ""));
  const old = page.locator("body[data-old]");

  await mark();
  await page.getByRole("heading", { name: "Ledighet med Ada" }).click();
  await deploy("2");
  await page.getByRole("button", { name: "Uppdatera" }).click();
  await expect(old).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Ledighet med Ada" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Uppdatera" })).toBeHidden();

  await mark();
  await deploy("3");
  await expect(old).toHaveCount(0);
});

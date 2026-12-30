import { expect, test } from "@playwright/test";
import { addPeriod, newPlan, signIn, synced, unique } from "./helpers.ts";

test("two people plan together, also when one is offline", async ({ browser }) => {
  // The plan starts out without an account, and comes along when signing in.
  const context = await browser.newContext();
  const first = await context.newPage();
  const plan = await newPlan(first);
  await synced(first, 4);
  await first.close();
  const kim = await signIn(context, unique("Kim"));
  await synced(kim);
  await kim.goto(`${plan}/sharing`);
  await kim.getByRole("button", { name: "Bjud in någon" }).click();
  const link = await kim.getByLabel("Inbjudningslänk").inputValue();

  const name = unique("Robin");
  const robin = await signIn(browser, name, new URL(link).pathname);
  await robin.getByRole("button", { name: /Gå med i/ }).click();
  await expect(robin).toHaveURL(new RegExp(`${plan}$`));
  await expect(kim.getByLabel(`Behörighet för ${name}`)).toHaveValue("editor");

  // Changes show up on the other's screen.
  await kim.goto(plan);
  await addPeriod(kim, "Kim", "2027-01-04", "2027-06-30");
  await expect(robin.getByRole("button", { name: /^Kim med Ada/ })).toBeVisible();

  // Both change the same period, one of them without a connection.
  await robin.context().setOffline(true);
  await robin.getByRole("button", { name: /^Kim med Ada/ }).click();
  await robin.getByRole("dialog").getByLabel("Sista dagen").fill("2027-07-31");
  await robin.getByRole("dialog").getByRole("button", { name: /^Spara/ }).click();
  await addPeriod(robin, "Robin", "2027-08-01", "2027-12-31", 5);
  await kim.getByRole("button", { name: /^Kim med Ada/ }).click();
  await kim.getByRole("dialog").getByRole("radio", { name: "6", exact: true }).check();
  await kim.getByRole("dialog").getByRole("button", { name: /^Spara/ }).click();
  await synced(kim);
  await robin.context().setOffline(false);
  for (const page of [kim, robin]) {
    await expect(page.getByRole("button", { name: /^Kim med Ada 4 jan\.? – 31 juli 2027 6 dagar/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Robin med Ada/ })).toBeVisible();
  }
  const numbers = await kim.locator(".tiles strong").allTextContents();
  await expect(robin.locator(".tiles strong")).toHaveText(numbers);

  // Someone who is removed no longer sees the plan.
  await kim.goto(`${plan}/sharing`);
  await kim.getByLabel(`Behörighet för ${name}`).selectOption("remove");
  await expect(robin.getByRole("button", { name: /^Kim med Ada/ })).toBeHidden();
});

test("someone who may only look can't change anything", async ({ browser }) => {
  const kim = await signIn(browser, unique("Kim"));
  const plan = await newPlan(kim);
  await addPeriod(kim, "Kim", "2027-01-04", "2027-06-30");
  await synced(kim);
  await kim.goto(`${plan}/sharing`);
  await kim.getByLabel("Den inbjudna").selectOption("viewer");
  await kim.getByRole("button", { name: "Bjud in någon" }).click();
  const viewer = await signIn(browser, unique("Farmor"), new URL(await kim.getByLabel("Inbjudningslänk").inputValue()).pathname);
  await viewer.getByRole("button", { name: /Gå med i/ }).click();
  await expect(viewer.getByText("Du kan se planen, men inte ändra den.")).toBeVisible();
  await expect(viewer.getByRole("button", { name: /^Kim med Ada/ })).toBeDisabled();
  await expect(viewer.getByRole("button", { name: /^Lägg till/ })).toHaveCount(0);
  await viewer.getByRole("link", { name: "Kalender" }).click();
  await expect(viewer.getByRole("button", { name: / 4 januari/ })).toBeDisabled();
  await viewer.getByRole("link", { name: "Familj" }).click();
  await expect(viewer.getByRole("region", { name: "Kim", exact: true }).getByLabel("Månadslön")).toBeDisabled();
});

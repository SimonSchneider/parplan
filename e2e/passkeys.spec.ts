import { expect, test, type Browser, type Page } from "@playwright/test";
import { newPlan, synced } from "./helpers.ts";
import { passkeysUrl, setupCode } from "./playwright.config.ts";

// The first account can only be made once, so these run in order.
test.describe.configure({ mode: "serial" });
test.use({ baseURL: passkeysUrl });

/** A device that has a screen lock, and whose owner always unlocks it. */
async function device(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  return page;
}

let anna: Page;
let plan: string;

test("the first account takes the setup code", async ({ browser }) => {
  anna = await device(browser);
  await anna.goto("/signin");
  await anna.getByLabel("Startkod").fill("not the setup code");
  await anna.getByLabel("Ditt namn").fill("Anna");
  await anna.getByRole("button", { name: "Skapa konto" }).click();
  await expect(anna.getByText("Fel startkod")).toBeVisible();
  await anna.getByLabel("Startkod").fill(setupCode);
  await anna.getByRole("button", { name: "Skapa konto" }).click();
  await expect(anna.getByRole("button", { name: "Skapa en plan" })).toBeVisible();

  const stranger = await device(browser);
  await stranger.goto("/signin");
  await expect(stranger.getByText("Be någon som använder den här servern om en inbjudan")).toBeVisible();
  await expect(stranger.getByLabel("Startkod")).toBeHidden();
  await stranger.getByRole("button", { name: "Logga in" }).click();
  await expect(stranger.getByRole("alert")).toBeVisible();
});

test("an invitation creates an account in the plan", async ({ browser }) => {
  plan = await newPlan(anna);
  await synced(anna);
  await anna.goto(`${plan}/sharing`);
  await anna.getByRole("button", { name: "Bjud in någon" }).click();
  const link = await anna.getByLabel("Inbjudningslänk").inputValue();

  const bert = await device(browser);
  await bert.goto(link);
  await expect(bert.getByText("Anna har bjudit in dig till planen")).toBeVisible();
  await bert.getByLabel("Ditt namn").fill("Bert");
  await bert.getByRole("button", { name: "Skapa konto och gå med" }).click();
  await expect(bert).toHaveURL(new RegExp(`${plan}$`));
  await expect(bert.getByRole("heading", { name: "Ledighet med Ada" })).toBeVisible();
  await expect(anna.getByLabel("Behörighet för Bert")).toHaveValue("editor");

  const late = await device(browser);
  await late.goto(link);
  await expect(late.getByText("redan använd")).toBeVisible();
  await expect(late.getByLabel("Ditt namn")).toBeHidden();
});

test("signing out and in again takes only the passkey", async () => {
  await anna.goto("/account");
  await anna.getByRole("button", { name: "Logga ut" }).click();
  // It ends on the start page. Going elsewhere before that would be overtaken by it.
  await expect(anna.getByRole("button", { name: "Skapa en plan" })).toBeVisible();
  await anna.goto("/signin");
  await anna.getByRole("button", { name: "Logga in" }).click();
  await expect(anna.getByRole("heading", { name: "Ledighet med Ada" })).toBeVisible();
});

test("an ended session leads back to where they were", async () => {
  await anna.goto("/account");
  await anna.context().clearCookies();
  await anna.reload();
  await anna.getByRole("link", { name: "Logga in", exact: true }).click();
  await anna.getByRole("button", { name: "Logga in" }).click();
  await expect(anna).toHaveURL(/\/account$/);
  await expect(anna.getByText("Allt är synkat")).toBeVisible();
});

test("another device gets in by a link, until its passkey is removed", async ({ browser }) => {
  const remove = anna.getByRole("button", { name: /^Ta bort/ });
  const confirm = anna.getByRole("dialog").getByRole("button", { name: "Ta bort" });
  await anna.goto("/account");
  await anna.getByRole("link", { name: "Nycklar" }).click();
  await remove.click();
  await confirm.click();
  await expect(anna.getByRole("status")).toContainText("enda");
  await anna.getByRole("button", { name: "Lägg till en nyckel på den här enheten" }).click();
  await expect(anna.getByRole("status")).toContainText("redan");

  await anna.getByRole("button", { name: "Logga in på en annan enhet" }).click();
  const link = await anna.getByLabel("Nyckellänk").inputValue();
  const laptop = await device(browser);
  await laptop.goto(link);
  await expect(laptop.getByText("Logga in på kontot Anna")).toBeVisible();
  await laptop.getByRole("button", { name: "Lägg till nyckel" }).click();
  await expect(laptop.getByRole("heading", { name: "Ledighet med Ada" })).toBeVisible();

  await anna.reload();
  await expect(remove).toHaveCount(2);
  await remove.last().click();
  await confirm.click();
  await expect(remove).toHaveCount(1);
  await laptop.reload();
  await expect(laptop.getByText("utloggad")).toBeVisible();
  await laptop.goto(link);
  await expect(laptop.getByText("redan använd")).toBeVisible();
});

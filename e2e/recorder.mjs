// Drives the built app in Chromium with a pretend microphone. SHOTS=dir also saves screenshots.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { serve } from "./server.mjs";
const { chromium } = createRequire(import.meta.url)("playwright");

const server = await serve(4599);
const browser = await chromium.launch({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
const problems = [];
const shots = process.env.SHOTS;

async function device(options = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, deviceScaleFactor: 2, permissions: ["microphone", "clipboard-read", "clipboard-write"], ...options });
  context.setDefaultTimeout(6000);
  const page = await context.newPage();
  watch(page);
  await page.goto(server.url);
  await page.getByRole("button", { name: "Record" }).waitFor();
  return { context, page };
}
const watch = (page) => {
  page.on("pageerror", (err) => problems.push(String(err)));
  page.on("console", (msg) => msg.type() === "error" && !/401|ERR_INTERNET_DISCONNECTED|Failed to load resource/.test(msg.text()) && problems.push(msg.text()));
};
const shot = (page, name) => (shots ? page.screenshot({ path: `${shots}/${name}.png` }) : undefined);
const record = (page) => page.getByRole("button", { name: "Record", exact: true });
const stop = (page) => page.getByRole("button", { name: "Stop", exact: true });
const cardCount = (page, count) => page.waitForFunction((n) => document.querySelectorAll(".card").length === n, count, { timeout: 5000 });
const cards = (page) => page.locator(".card");

async function check(name, run) {
  try {
    await run();
    console.log(`ok   ${name}`);
  } catch (err) {
    console.log(`FAIL ${name}\n${err.stack}`);
    process.exitCode = 1;
  }
}

const phone = await device();
const { page } = phone;
await shot(page, "1-deck");

await check("a tap starts, another stops, and the take is in the inbox", async () => {
  await record(page).click();
  await stop(page).waitFor();
  await page.waitForTimeout(3000);
  await page.getByRole("button", { name: /^Mark/ }).click();
  await shot(page, "2-recording");
  await page.waitForTimeout(700);
  await stop(page).click();
  await cards(page).first().waitFor({ timeout: 5000 });
  assert.equal(await cards(page).count(), 1);
  assert.match(await page.locator(".card .facts").innerText(), /^00:0[345]/);
  await shot(page, "3-inbox-signed-out");
});

await check("it plays, and the position moves", async () => {
  await page.getByRole("button", { name: "Play" }).click();
  await page.getByRole("button", { name: "Pause" }).waitFor();
  await page.waitForTimeout(1200);
  assert.ok(Number(await page.getByRole("slider").getAttribute("aria-valuenow")) >= 1);
  await page.getByRole("button", { name: "Pause" }).click();
});

await check("holding records only while held", async () => {
  await page.getByRole("link", { name: "New take" }).click();
  const box = await record(page).boundingBox();
  await page.mouse.move(box.x + 20, box.y + 20);
  await page.mouse.down();
  await page.waitForTimeout(1600);
  await page.mouse.up();
  await page.waitForFunction(() => document.querySelectorAll(".card").length === 2, null, { timeout: 5000 });
});

await check("the keyboard works", async () => {
  await page.getByRole("link", { name: "New take" }).click();
  await record(page).focus();
  await page.keyboard.press("Space");
  await stop(page).waitFor();
  await page.waitForTimeout(1200);
  await page.keyboard.press("Space");
  await page.waitForFunction(() => document.querySelectorAll(".card").length === 3, null, { timeout: 5000 });
});

await check("a tab killed mid-take loses about a second at most", async () => {
  await page.getByRole("link", { name: "New take" }).click();
  await record(page).click();
  await stop(page).waitFor();
  await page.waitForTimeout(4300);
  // A second tab must leave a take that's still going alone.
  const second = await phone.context.newPage();
  await second.goto(`${server.url}/#inbox`);
  await second.locator(".card").first().waitFor();
  assert.equal(await second.locator(".card").count(), 3);
  const cdp = await phone.context.newCDPSession(page);
  void cdp.send("Page.crash").catch(() => {});
  await second.waitForTimeout(800);
  await page.close();
  await second.reload();
  await second.getByText("We saved a take that was cut off.").waitFor();
  assert.equal(await second.locator(".card").count(), 4);
  assert.match(await second.locator(".card-open .facts").innerText(), /00:0[345].*Cut short/);
  await second.getByRole("button", { name: "Play" }).click();
  await second.getByRole("button", { name: "Pause" }).waitFor();
  await second.waitForTimeout(700);
  assert.ok((await second.locator(".card-open .small").count()) === 0);
  phone.page = second;
  watch(second);
});

await check("it opens and records with no connection", async () => {
  const p = phone.page;
  await p.evaluate(() => navigator.serviceWorker.ready);
  await phone.context.setOffline(true);
  await p.goto(`${server.url}/`);
  await record(p).click();
  await stop(p).waitFor();
  await p.waitForTimeout(1200);
  await stop(p).click();
  await p.waitForFunction(() => document.querySelectorAll(".card").length === 5, null, { timeout: 5000 });
  await phone.context.setOffline(false);
});

await check("signing in saves takes to the account, with words and a title in ten seconds", async () => {
  const p = phone.page;
  server.state.user = { did: server.state.pds.did, handle: "sam.test" };
  await p.reload();
  const began = Date.now();
  await p.locator(".card-open", { hasText: "Call Sam about the boat" }).waitFor({ timeout: 10_000 });
  console.log(`     words and title after ${Date.now() - began} ms (pretend transcriber)`);
  await p.getByText("In your account").waitFor({ timeout: 10_000 });
  assert.equal(server.state.pds.blobs.size, 5);
  assert.match(await p.locator(".card-open .chip").first().innerText(), /Copy as task/);
  await shot(p, "4-inbox");
});

await check("the take page sets words by voice and seeks to a tapped word", async () => {
  const p = phone.page;
  await p.locator(".card-button").last().click();
  await p.locator(".card-open h3 a").click();
  await p.getByText("boat.", { exact: true }).click();
  await p.getByRole("button", { name: "Play" }).click();
  await p.waitForTimeout(300);
  assert.equal(await p.locator("[data-now]").innerText(), "boat.");
  assert.ok((await p.locator("[data-marked]").count()) >= 1);
  await p.getByRole("button", { name: "Pause" }).click().catch(() => {});
  await shot(p, "5-take");
});

await check("filing, renaming and deleting reach the account", async () => {
  const p = phone.page;
  await p.getByLabel("Title").fill("Ring Sam");
  await p.getByLabel("Title").press("Enter");
  await p.getByRole("button", { name: "Copy as task" }).click();
  await p.getByText("Task copied.").waitFor();
  assert.match(await p.evaluate(() => navigator.clipboard.readText()), /^- \[ \] Ring Sam\n {2}> Remind me/);
  await p.waitForFunction(() => !document.querySelector(".toast[data-shown]"));
  await p.getByRole("link", { name: "Vault" }).first().click();
  await cardCount(p, 1);
  await p.getByRole("searchbox").fill("boat");
  await cardCount(p, 1);
  await p.getByRole("searchbox").fill("zebra");
  await cardCount(p, 0);
  await p.getByRole("link", { name: "Inbox" }).first().click();
  await p.locator(".card-open h3 a").click();
  await p.getByRole("button", { name: "Delete", exact: true }).click();
  await p.getByRole("button", { name: "Delete take" }).click();
  await p.waitForFunction(() => document.querySelectorAll(".card").length === 3);
  await p.getByText("In your account").waitFor({ timeout: 10_000 });
  const notes = [...server.state.pds.records].filter(([key]) => key.includes(".note|")).map(([, note]) => note);
  assert.equal(notes.filter((note) => note.deleted).length, 1);
  assert.equal(notes.filter((note) => note.title === "Ring Sam" && note.place === "done").length, 1);
});

await check("another device gets the takes and plays one it never recorded", async () => {
  const desk = await device({ viewport: { width: 1280, height: 860 }, hasTouch: false });
  await desk.page.waitForFunction(() => document.querySelectorAll(".card").length === 3, null, { timeout: 10_000 });
  await desk.page.getByRole("button", { name: "Play" }).click();
  await desk.page.getByRole("button", { name: "Pause" }).waitFor();
  await desk.page.waitForTimeout(1300);
  assert.ok(Number(await desk.page.getByRole("slider").getAttribute("aria-valuenow")) >= 1);
  await shot(desk.page, "6-desktop");
  await desk.page.locator(".card-open h3 a").click();
  await shot(desk.page, "7-desktop-take");
  await desk.context.close();
});

await check("one person can be let in, and shut out again", async () => {
  const p = phone.page;
  await p.locator(".card-open h3 a").click();
  await p.getByLabel("Their Bluesky handle").fill("nobody.test");
  await p.getByRole("button", { name: "Share", exact: true }).click();
  await p.getByText("Nobody has that handle.").waitFor();
  await p.getByLabel("Their Bluesky handle").fill("@ada.test");
  await p.getByRole("button", { name: "Share", exact: true }).click();
  await p.getByText("Shared. Now send them the link.").waitFor();
  await p.getByRole("button", { name: "Copy link" }).click();
  await p.getByText("Link copied.").waitFor();
  const link = await p.evaluate(() => navigator.clipboard.readText());
  await shot(p, "10-share");

  const ada = await device();
  await ada.context.addCookies([{ name: "who", value: "nobody", url: server.url }]);
  await ada.page.evaluate(() => localStorage.clear());
  await ada.page.goto(link);
  await ada.page.reload();
  await ada.page.getByText("Somebody shared a voice note").waitFor();
  await ada.context.addCookies([{ name: "who", value: "ada", url: server.url }]);
  await ada.page.reload();
  await ada.page.getByRole("heading", { name: "Call Sam about the boat" }).waitFor();
  await ada.page.getByRole("button", { name: "Play" }).click();
  await ada.page.getByRole("button", { name: "Pause" }).waitFor();
  await shot(ada.page, "11-shared-with-me");
  await p.getByRole("button", { name: "Stop sharing" }).click();
  await p.getByText("can’t open it any more").waitFor();
  await ada.page.reload();
  await ada.page.getByText("isn’t shared with the account").waitFor();
  await ada.context.close();
  await p.getByRole("link", { name: "Inbox" }).first().click();
  await p.getByText("In your account").waitFor();
});

await check("signing out puts the account's takes away", async () => {
  const p = phone.page;
  await p.getByRole("link", { name: "In your account" }).click();
  await shot(p, "8-account");
  await p.getByRole("button", { name: "Sign out" }).click();
  await p.getByRole("heading", { name: "Sign in" }).waitFor();
  await shot(p, "9-sign-in");
  await p.getByRole("link", { name: "Back to inbox" }).click();
  assert.equal(await cards(p).count(), 0);
});

await check("no errors in the console", () => assert.deepEqual(problems, []));
await browser.close();
await server.close();

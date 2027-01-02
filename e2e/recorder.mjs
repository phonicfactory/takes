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
  // The Worker's live sockets, held here: send "changed" down one to be the Worker.
  const sockets = [];
  await context.routeWebSocket(/\/api\/live$/, (socket) => void sockets.push(socket));
  const page = await context.newPage();
  watch(page);
  await page.goto(server.url);
  await page.getByRole("button", { name: "Record" }).waitFor();
  return { context, page, sockets };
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

const saved = (p) => p.locator('.account-link[data-sync="saved"]').waitFor({ timeout: 10_000 });

const phone = await device();
const { page } = phone;
await shot(page, "1-deck");

await check("a tap starts, another stops, and the take is in Drafts", async () => {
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
  await shot(page, "3-drafts-signed-out");
});

await check("it plays, and the position moves", async () => {
  await page.getByRole("button", { name: "Play" }).click();
  await page.getByRole("button", { name: "Pause" }).waitFor();
  await page.waitForTimeout(1200);
  assert.ok(Number(await page.getByRole("slider").getAttribute("aria-valuenow")) >= 1);
  await page.getByRole("button", { name: "Pause" }).click();
});

await check("holding records only while held", async () => {
  await page.locator(".to-deck").click();
  const box = await record(page).boundingBox();
  await page.mouse.move(box.x + 20, box.y + 20);
  await page.mouse.down();
  await page.waitForTimeout(1600);
  await page.mouse.up();
  await page.waitForFunction(() => document.querySelectorAll(".card").length === 2, null, { timeout: 5000 });
});

await check("the keyboard works", async () => {
  await page.locator(".to-deck").click();
  await record(page).focus();
  await page.keyboard.press("Space");
  await stop(page).waitFor();
  await page.waitForTimeout(1200);
  await page.keyboard.press("Space");
  await page.waitForFunction(() => document.querySelectorAll(".card").length === 3, null, { timeout: 5000 });
});

await check("a tab killed mid-take loses about a second at most", async () => {
  await page.locator(".to-deck").click();
  await record(page).click();
  await stop(page).waitFor();
  await page.waitForTimeout(4300);
  // A second tab must leave a take that's still going alone.
  const second = await phone.context.newPage();
  await second.goto(`${server.url}/#drafts`);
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
  const note = p.getByText("Offline. Takes save to this device.").filter({ visible: true });
  await note.waitFor();
  await shot(p, "19-offline");
  await record(p).click();
  await stop(p).waitFor();
  await p.waitForTimeout(1200);
  await stop(p).click();
  await p.waitForFunction(() => document.querySelectorAll(".card").length === 5, null, { timeout: 5000 });
  await note.waitFor();
  await phone.context.setOffline(false);
  await note.waitFor({ state: "hidden" });
});

await check("signing in saves takes to the account, with words and a title in ten seconds", async () => {
  const p = phone.page;
  server.state.user = { did: server.state.pds.did, handle: "sam.test" };
  await p.reload();
  const began = Date.now();
  await p.getByRole("img", { name: "Saving" }).waitFor();
  await p.locator(".card-open", { hasText: "Call Sam about the boat" }).waitFor({ timeout: 10_000 });
  console.log(`     words and title after ${Date.now() - began} ms (pretend transcriber)`);
  await saved(p);
  assert.equal(server.state.pds.blobs.size, 5);
  assert.match(await p.locator(".card-open .chip").first().innerText(), /Make a task/);
  await shot(p, "4-drafts");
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

await check("the timer fits a small phone at its widest", async () => {
  const small = await device({ viewport: { width: 320, height: 640 } });
  await record(small.page).click();
  await small.page.locator(".timer").waitFor();
  const [timer, room] = await small.page.evaluate(() => {
    const widest = document.querySelector(".timer").cloneNode();
    widest.textContent = "28:48";
    widest.style.cssText = "--force: 1; width: max-content; transition: none";
    document.querySelector(".stage").append(widest);
    return [widest.getBoundingClientRect().width, document.querySelector(".stage").clientWidth];
  });
  assert.ok(timer <= room, `${timer} in ${room}`);
  await small.context.close();
});

await check("only the fonts everyone needs are fetched up front, and another alphabet is kept once used", async () => {
  const fresh = await device();
  await fresh.page.evaluate(() => navigator.serviceWorker.ready);
  const kept = () => fresh.page.evaluate(async () => (await (await caches.open((await caches.keys())[0])).keys()).map(({ url }) => url).filter((url) => url.endsWith(".woff2")));
  assert.deepEqual((await kept()).filter((url) => !/-latin-(?!ext)/.test(url)), []);
  await fresh.page.reload();
  await fresh.page.evaluate(() => document.fonts.load('500 16px "IBM Plex Mono"', "Ж"));
  await fresh.page.waitForTimeout(300);
  assert.ok((await kept()).some((url) => /-cyrillic-500/.test(url)));
  await fresh.context.close();
});

const surface = (p, name) => p.getByRole("navigation", { name: "Surfaces" }).getByRole("link", { name: new RegExp(`^${name}`) });
const fold = (p, name) => p.getByRole("button", { name: new RegExp(`^${name}`) });
const notes = () => [...server.state.pds.records].filter(([key]) => key.includes(".note|")).map(([, note]) => note);

await check("continuing adds to the same draft, and it plays straight through", async () => {
  const p = phone.page;
  await surface(p, "Drafts").click();
  await cardCount(p, 5);
  await p.getByRole("link", { name: "Continue" }).click();
  await p.getByText("Adding to").waitFor();
  await shot(p, "12-continue");
  await record(p).click();
  await stop(p).waitFor();
  await p.waitForTimeout(1500);
  await stop(p).click();
  await cards(p).first().waitFor();
  await cardCount(p, 5);
  await p.waitForFunction(() => document.querySelector(".card-open .excerpt").textContent.match(/boat/g)?.length === 2, null, { timeout: 10_000 });
  await saved(p);
  assert.equal(server.state.pds.blobs.size, 6);
  const length = Number(await p.getByRole("slider").getAttribute("aria-valuemax"));
  await p.getByRole("button", { name: "Play" }).click();
  await p.getByRole("button", { name: "Pause" }).waitFor();
  await p.getByRole("button", { name: "Play" }).waitFor({ timeout: 8000 });
  assert.ok(Number(await p.getByRole("slider").getAttribute("aria-valuenow")) >= length - 1);
});

await check("renaming, filing and discarding reach the account, and Filed stays how you left it", async () => {
  const p = phone.page;
  assert.equal(await fold(p, "Filed").getAttribute("aria-expanded"), "false");
  await p.locator(".card-open h3 a").click();
  await p.getByLabel("Title").fill("Ring Sam");
  await p.getByLabel("Title").press("Enter");
  await p.getByRole("button", { name: "File", exact: true }).click();
  await p.getByText("It stays private.").waitFor();
  await cardCount(p, 4);
  await fold(p, "Filed").click();
  await cardCount(p, 5);
  await p.reload();
  await p.getByRole("link", { name: /Ring Sam/ }).waitFor();
  assert.equal(await fold(p, "Filed").getAttribute("aria-expanded"), "true");
  await p.getByRole("searchbox").fill("zebra");
  await cardCount(p, 4);
  await p.getByRole("searchbox").fill("boat");
  await cardCount(p, 5);
  await shot(p, "13-filed");
  await fold(p, "Filed").click();
  await p.reload();
  await cardCount(p, 4);
  await p.getByRole("button", { name: "Discard" }).click();
  await p.getByRole("button", { name: "Delete take" }).click();
  await cardCount(p, 3);
  await saved(p);
  assert.equal(notes().filter((note) => note.deleted).length, 1);
  assert.equal(notes().filter((note) => note.title === "Ring Sam" && note.visibility === "filed").length, 1);
});

await check("a route can be undone for a few seconds", async () => {
  const p = phone.page;
  await p.getByRole("button", { name: "Share with" }).click();
  await p.getByLabel("Their Bluesky handle").fill("ada.test");
  await p.getByRole("button", { name: "Share", exact: true }).click();
  await p.getByText("Sharing with ada.test.").waitFor();
  await cardCount(p, 2);
  await shot(p, "14-undo");
  await p.getByRole("button", { name: "Undo" }).click();
  await cardCount(p, 3);
  await p.waitForTimeout(5000);
  assert.ok(notes().every((note) => !note.sharedWith));
});

await check("routes made offline survive a reload and go by themselves", async () => {
  const p = phone.page;
  await surface(p, "Outbox").click();
  await p.getByText("Nothing waiting", { exact: true }).waitFor();
  assert.equal(await fold(p, "Sent log").getAttribute("aria-expanded"), "false");
  await shot(p, "15-all-sent");
  await surface(p, "Drafts").click();
  await phone.context.setOffline(true);
  await p.locator(".card-open h3 a").click();
  for (const handle of ["ada.test", "nobody.test"]) {
    await p.getByRole("button", { name: "Share with" }).click();
    await p.getByLabel("Their Bluesky handle").fill(handle);
    await p.getByRole("button", { name: "Share", exact: true }).click();
    await p.getByText(`Sharing with ${handle}.`).waitFor();
  }
  await p.getByRole("button", { name: "Make a task" }).click();
  await surface(p, "Outbox").click();
  await cardCount(p, 3);
  await p.waitForTimeout(4500);
  await p.reload();
  await cardCount(p, 3);
  assert.equal(await p.getByText("Waiting for a connection").count(), 2);
  await shot(p, "16-outbox-offline");
  await phone.context.setOffline(false);
  await p.getByText("Nobody has that handle.").waitFor({ timeout: 10_000 });
  await cardCount(p, 2);
});

await check("a failure is pinned on top with two ways out, and a retry sends nothing twice", async () => {
  const p = phone.page;
  const top = cards(p).first();
  assert.equal(await top.getAttribute("data-status"), "failed");
  assert.deepEqual(await top.locator(".routes button").allInnerTexts(), ["Retry", "Move back to Drafts"]);
  await fold(p, "Sent log").click();
  assert.equal(await p.locator(".receipt").count(), 1);
  await shot(p, "17-outbox-failed");
  const nav = await p.locator(".surfaces").evaluate((el) => [el.scrollWidth, el.clientWidth]);
  assert.ok(nav[0] <= nav[1], "the surfaces fit across a phone");
  await top.getByRole("button", { name: "Retry" }).click();
  await p.locator('[data-status="failed"]').waitFor({ timeout: 8000 });
  assert.equal(await p.locator(".receipt").count(), 1);
  await p.locator('[data-status="staged"] .card-button').click();
  await p.getByRole("button", { name: "Copy task" }).click();
  await p.getByText("Task copied.").waitFor();
  assert.match(await p.evaluate(() => navigator.clipboard.readText()), /^- \[ \] Call Sam about the boat\n {2}> Remind me/);
  await p.locator(".receipt").nth(1).waitFor();
  await cards(p).first().getByRole("button", { name: "Move back to Drafts" }).click();
  await p.getByText("All sent", { exact: true }).waitFor();
  await shot(p, "18-sent-log");
  await p.reload();
  await p.locator(".receipt").nth(1).waitFor();
  assert.equal(await p.locator(".receipt").count(), 2);
  await p.locator(".receipt").first().getByRole("button", { name: "Play" }).click();
  await p.locator(".receipt").first().getByRole("button", { name: "Pause" }).click();
  await p.locator(".receipt", { hasText: "Task" }).getByRole("button", { name: /^Remove/ }).click();
  await p.getByText("What you sent is still sent.").waitFor();
  assert.equal(await p.locator(".receipt").count(), 1);
  await surface(p, "Drafts").click();
  await cardCount(p, 3);
  await saved(p);
});

await check("another device gets the takes and plays one it never recorded", async () => {
  const desk = await device({ viewport: { width: 1280, height: 860 }, hasTouch: false });
  await desk.page.waitForFunction(() => document.querySelectorAll(".card").length === 3, null, { timeout: 10_000 });
  // The deck has no tab here, so the page beside it is the one that's marked.
  assert.equal(await surface(desk.page, "Drafts").getAttribute("aria-current"), "page");
  await desk.page.getByRole("button", { name: "Play" }).click();
  await desk.page.getByRole("button", { name: "Pause" }).waitFor();
  await desk.page.waitForTimeout(1300);
  assert.ok(Number(await desk.page.getByRole("slider").getAttribute("aria-valuenow")) >= 1);
  await shot(desk.page, "6-desktop");
  await record(desk.page).focus();
  await desk.page.keyboard.press("Tab");
  assert.match(await desk.page.evaluate(() => document.activeElement.textContent), /^Drafts/, "the bar comes before the page below it");
  await surface(desk.page, "Outbox").click();
  await fold(desk.page, "Sent log").click();
  // What the phone sent, including the receipt it removed from its own log.
  assert.equal(await desk.page.locator(".receipt").count(), 2);
  await shot(desk.page, "7-desktop-outbox");
  await desk.context.close();
});

await check("the person it was shared with can open it, until they can't", async () => {
  const p = phone.page;
  await surface(p, "Outbox").click();
  await p.getByRole("button", { name: "Copy link" }).click();
  await p.getByText("Link copied.").waitFor();
  const link = await p.evaluate(() => navigator.clipboard.readText());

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
  await p.locator(".receipt a").first().click();
  await p.getByRole("button", { name: "Stop sharing" }).click();
  await p.getByText("can’t open it any more").waitFor();
  await ada.page.reload();
  await ada.page.getByText("isn’t shared with the account").waitFor();
  await ada.context.close();
  await saved(p);
});

await check("an app that can't open says so, and Try again mends a bad copy of it", async () => {
  const other = await device();
  const p = other.page;
  await p.evaluate(() => navigator.serviceWorker.ready);
  await p.reload();
  // What a deploy could leave behind: the home page, kept in place of the script.
  await p.evaluate(async () => {
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const { url } of await cache.keys()) if (/index-.*\.js$/.test(url)) await cache.put(url, new Response("<!doctype html>", { headers: { "content-type": "text/html" } }));
    }
  });
  p.removeAllListeners("console");
  await p.reload();
  const again = p.getByRole("link", { name: "Try again" });
  await again.waitFor({ timeout: 9000 });
  await shot(p, "28-not-opening");
  // With no connection there's nothing better, and nothing is thrown away.
  await other.context.setOffline(true);
  await again.click();
  await again.waitFor({ timeout: 9000 });
  await other.context.setOffline(false);
  await again.click();
  await record(p).waitFor();
  assert.equal(new URL(p.url()).search, "");
  // And it opens without a connection again.
  await p.waitForFunction(async () => (await Promise.all((await caches.keys()).map(async (name) => (await (await caches.open(name)).keys()).length))).some((n) => n > 5));
  await other.context.setOffline(true);
  await p.reload();
  await record(p).waitFor();
  await other.context.close();
});

await check("storage that never answers is said, not a blank page", async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const p = await context.newPage();
  await p.addInitScript(() => {
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (...args) {
      const request = open.apply(this, args);
      request.addEventListener = () => {};
      return request;
    };
  });
  await p.goto(server.url);
  await p.getByRole("alert").getByText("storage isn’t answering").waitFor({ timeout: 14_000 });
  await context.close();
});

await check("routes change order once it's known what a take calls for, but not once you've begun to choose", async () => {
  const { context, page: p, sockets } = await device();
  let reads = 0;
  p.on("request", (request) => request.method() === "GET" && request.url().endsWith("/transcript") && reads++);
  const first = () => p.locator(".chip[data-first]").innerText();
  const take = async () => {
    server.transcriber.intent = undefined;
    await record(p).click();
    await stop(p).waitFor();
    await p.waitForTimeout(1200);
    await stop(p).click();
    // The new one, not an older draft from the account that says the same.
    await p.locator(".card-open .excerpt", { hasText: "Writing it down" }).waitFor();
    await p.locator(".card-open .excerpt", { hasText: "Remind me" }).waitFor({ timeout: 10_000 });
  };
  await take();
  assert.equal(await first(), "Make a task");
  // It's asked again once, and then only when there's news.
  await p.waitForTimeout(5500);
  const before = reads;
  await p.waitForTimeout(3000);
  assert.equal(reads, before);
  server.transcriber.intent = { todo: 20, addressed: 900 };
  sockets.at(-1).send("changed");
  await p.locator(".chip[data-first]", { hasText: "Share with" }).waitFor();
  assert.equal(await p.locator(".chip", { hasText: "Make a task" }).count(), 0);

  await p.locator(".to-deck").click();
  await take();
  await p.getByRole("button", { name: "Share with…" }).click();
  const order = await p.locator(".card-open .chip").allInnerTexts();
  server.transcriber.intent = { todo: 20, addressed: 20 };
  const heard = p.waitForResponse((res) => res.url().endsWith("/transcript"));
  sockets.at(-1).send("changed");
  await heard;
  await p.waitForTimeout(400);
  assert.deepEqual(await p.locator(".card-open .chip").allInnerTexts(), order);
  server.transcriber.intent = null;
  await context.close();
});

await check("words travel between a list and a take, and nobody has to watch", async () => {
  const p = await phone.context.newPage();
  watch(p);
  await p.goto(`${server.url}/?demo=1#drafts`);
  await cardCount(p, 3);
  const opacity = () => p.getByLabel("Title").evaluate((el) => getComputedStyle(el).opacity);
  // Stopped part way, to look at.
  const midway = (page, click) =>
    page.evaluate(async (selector) => {
      document.querySelector(selector).click();
      await new Promise((resolve) => addEventListener("hashchange", () => requestAnimationFrame(resolve), { once: true }));
      for (const trip of document.getAnimations().filter(({ effect }) => effect.getTiming().duration === 260)) {
        trip.pause();
        trip.currentTime = 100;
      }
      return [...document.querySelectorAll(".morph")].map((el) => {
        const { fontVariationSettings, textTransform } = getComputedStyle(el);
        return { text: el.textContent, weight: Number(/"wght" ([\d.]+)/.exec(fontVariationSettings)[1]), textTransform, width: Math.round(el.getBoundingClientRect().width) };
      });
    }, click);
  const land = (page) => page.evaluate(() => document.getAnimations().forEach((trip) => trip.play()));

  const there = await midway(p, ".card-open h3 a");
  assert.deepEqual(there.map(({ text }) => text), ["Drafts", "Start with the sound"]);
  assert.ok(there[0].weight > 500 && there[0].weight < 800);
  assert.equal(await opacity(), "0");
  await shot(p, "25-opening");
  await land(p);
  await p.locator(".morph").first().waitFor({ state: "detached" });
  assert.equal(await opacity(), "1");
  await shot(p, "26-opened");

  const back = await midway(p, ".take .back");
  assert.deepEqual(back.map(({ text }) => text), ["Drafts", "Start with the sound"]);
  await shot(p, "27-closing");
  // Going on before it lands leaves nothing behind.
  await p.locator(".card-open h3 a").evaluate((el) => el.click());
  await p.getByLabel("Title").waitFor();
  await p.waitForTimeout(500);
  assert.equal(await p.locator(".morph").count(), 0);
  assert.equal(await opacity(), "1");

  // A list is where it was left.
  await p.setViewportSize({ width: 390, height: 500 });
  await p.locator(".take .back").click();
  await cardCount(p, 3);
  await p.waitForTimeout(400);
  const scroll = (to) => p.evaluate((y) => (y === undefined || scrollTo(0, y), Math.round(scrollY)), to);
  await scroll(60);
  await p.locator(".card-open h3 a").evaluate((el) => el.click());
  await p.getByLabel("Title").waitFor();
  assert.equal(await scroll(), 0);
  await p.locator(".take .back").click();
  await cardCount(p, 3);
  assert.equal(await scroll(), 60);

  await p.emulateMedia({ reducedMotion: "reduce" });
  await p.waitForTimeout(400);
  assert.deepEqual(await midway(p, ".card-open h3 a"), []);
  await p.close();
});

await check("a link to it has a title and a picture", async () => {
  const page = await (await fetch(`${server.url}/`)).text();
  const meta = (name) => page.match(new RegExp(`<meta (?:property|name)="${name}" content="([^"]+)"`))?.[1];
  assert.ok(meta("og:title"));
  const image = await fetch(server.url + new URL(meta("og:image")).pathname);
  assert.equal(image.headers.get("content-type"), "image/png");
  const png = Buffer.from(await image.arrayBuffer());
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)].map(String), [meta("og:image:width"), meta("og:image:height")]);
});

await check("the demo shows every state, and leaves real takes and the account alone", async () => {
  const p = phone.page;
  await surface(p, "Drafts").click();
  await p.getByRole("heading", { name: "Drafts", exact: true }).waitFor();
  // What's stored, not what's drawn: this is about the data.
  const stored = () =>
    p.evaluate(
      () =>
        new Promise((resolve, reject) => {
          const open = indexedDB.open("takes");
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const tx = open.result.transaction(["takes", "edges", "audio"]);
            const all = ["takes", "edges", "audio"].map((name) => tx.objectStore(name).getAllKeys());
            tx.oncomplete = () => {
              open.result.close();
              resolve(all.map(({ result }) => result));
            };
          };
        }),
    );
  const before = await stored();
  const drawn = await cards(p).count();
  const records = server.state.pds.records.size;
  const demo = await phone.context.newPage();
  watch(demo);
  const calls = [];
  demo.on("request", (request) => /\/(api|auth)\//.test(request.url()) && calls.push(request.url()));
  await demo.goto(`${server.url}/?demo=1#drafts`);
  await cardCount(demo, 3);
  const noteAt = async (name) => {
    await surface(demo, name).click();
    await demo.waitForFunction((hash) => location.hash === hash, name === "Deck" ? "" : `#${name.toLowerCase()}`);
    await demo.waitForTimeout(100);
    return Math.round((await demo.locator(".offline:visible").boundingBox()).y);
  };
  const places = [await noteAt("Deck"), await noteAt("Outbox"), await noteAt("Drafts")];
  assert.equal(new Set(places).size, 1, `the note moves: ${places}`);
  await shot(demo, "20-demo-drafts");
  await demo.getByRole("button", { name: "Play" }).click();
  await demo.getByRole("button", { name: "Pause" }).waitFor();
  await demo.waitForFunction(() => Number(document.querySelector('[role="slider"]').getAttribute("aria-valuenow")) > 0, null, { timeout: 5000 });
  await demo.getByRole("button", { name: "Pause" }).click();
  await demo.locator(".card-open h3 a").click();
  await demo.locator(".beat[data-marked]").first().waitFor();
  await shot(demo, "21-demo-take");
  await surface(demo, "Outbox").click();
  await cardCount(demo, 4);
  // Folds remember how they were left, and an earlier check may have opened this one.
  if ((await fold(demo, "Sent log").getAttribute("aria-expanded")) !== "true") await fold(demo, "Sent log").click();
  await demo.locator(".receipt").nth(1).waitFor();
  assert.equal(await demo.locator(".receipt").count(), 2);
  await shot(demo, "22-demo-outbox");
  await demo.getByRole("button", { name: "Retry" }).click();
  await demo.locator('[data-status="failed"]').waitFor({ state: "detached" });
  await demo.locator(".to-deck").click();
  assert.ok(await record(demo).isDisabled());
  await demo.getByRole("link", { name: "Account" }).click();
  await demo.getByRole("link", { name: "Leave the demo" }).waitFor();
  assert.equal(await demo.getByText(/signed in/i).count(), 0);
  await shot(demo, "24-demo-account");
  await demo.locator(".to-deck").click();
  await shot(demo, "23-demo-deck");
  await demo.waitForTimeout(1500);
  assert.deepEqual(calls, []);
  await demo.close();
  await p.reload();
  await p.getByRole("heading", { name: "Drafts", exact: true }).waitFor();
  assert.deepEqual(await stored(), before);
  await cardCount(p, drawn);
  assert.equal(server.state.pds.records.size, records);
});

await check("nothing on any surface says inbox", async () => {
  const p = phone.page;
  for (const page of ["", "drafts", "outbox", "account"]) {
    await p.goto(`${server.url}/#${page}`);
    assert.doesNotMatch(await p.content(), /inbox/i);
  }
});

await check("signing out puts the account's takes away", async () => {
  const p = phone.page;
  await p.getByRole("link", { name: "Account" }).click();
  await p.getByText("Everything is saved to your account.").waitFor();
  await shot(p, "8-account");
  await p.getByRole("button", { name: "Sign out" }).click();
  await p.getByRole("heading", { name: "Sign in" }).waitFor();
  await shot(p, "9-sign-in");
  // Stands in for Bluesky's search.
  await p.route("https://public.api.bsky.app/**", (route) =>
    route.fulfill({
      headers: { "access-control-allow-origin": "*" },
      json: { actors: [{ did: "did:plc:ada", handle: "ada.test", displayName: "Ada" }, { did: "did:plc:adam", handle: "adam.test" }] },
    }),
  );
  const asked = [];
  await p.route("**/auth/login", (route) => {
    asked.push(route.request().postDataJSON().handle);
    return route.fulfill({ status: 502, json: { error: "authorize_failed" } });
  });
  const handle = p.getByRole("combobox");
  const askedFor = async (expected) => {
    await p.getByRole("alert").waitFor();
    assert.equal(asked.pop(), expected);
  };
  await handle.fill("ada");
  await p.getByRole("option").nth(1).waitFor();
  await shot(p, "10-suggestions");
  await p.getByRole("option", { name: /^Ada/ }).tap();
  await askedFor("ada.test");
  await handle.fill("ad");
  await p.getByRole("option").nth(1).waitFor();
  await handle.press("ArrowDown");
  await handle.press("ArrowDown");
  await handle.press("Enter");
  await askedFor("adam.test");
  await handle.fill("sam.test");
  await p.getByRole("option").first().waitFor();
  await handle.press("Escape");
  await p.getByRole("option").first().waitFor({ state: "detached" });
  await p.getByRole("button", { name: "Sign in", exact: true }).click();
  await askedFor("sam.test");
  await p.getByRole("link", { name: "Back to Drafts" }).click();
  assert.equal(await cards(p).count(), 0);
});

await check("no errors in the console", () => assert.deepEqual(problems, []));
await browser.close();
await server.close();

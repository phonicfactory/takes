// Draws public/share.png, the picture shown when somebody sends a link to Takes. Needs Playwright.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
const { chromium } = createRequire(import.meta.url)("playwright");
const font = readFileSync("node_modules/@fontsource-variable/archivo/files/archivo-latin-standard-normal.woff2").toString("base64");
const theme = readFileSync("src/theme/field-deck.css", "utf8");

// Loudness of a made-up sentence, one number per column of dots.
const words = [[4, 60], [7, 85], [3, 45], [0, 3], [8, 70], [5, 100], [0, 5], [3, 50], [6, 75], [9, 90], [0, 4], [5, 55], [4, 70], [7, 40]];
const levels = words.flatMap(([length, loud]) => [...Array.from({ length }, (_, i) => loud * (0.55 + 0.45 * Math.sin((Math.PI * (i + 0.5)) / length))), ...Array(length ? 1 : loud).fill(0)]);
const PITCH = 1072 / levels.length;
const ROWS = 5;
const dots = levels.flatMap((level, x) => {
  const reach = (level / 100) * ROWS;
  return Array.from({ length: ROWS * 2 + 1 }, (_, i) => i - ROWS).map((row) => {
    const size = row === 0 ? 0.16 + (level / 100) * 0.3 : Math.abs(row) < reach ? (1 - Math.abs(row) / (reach + 1)) * 0.48 : 0;
    return size && `<circle cx="${(x + 0.5) * PITCH}" cy="${(row + ROWS + 0.5) * PITCH}" r="${size * PITCH}"/>`;
  });
});

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.setContent(`<style>
  @font-face { font-family: "Archivo Variable"; src: url(data:font/woff2;base64,${font}); font-weight: 100 900; font-stretch: 62% 125%; }
  ${theme}
  * { box-sizing: border-box; margin: 0; }
  body { width: 1200px; height: 630px; padding: 56px 64px; background: var(--paper); color: var(--ink); font-family: var(--font); display: flex; flex-direction: column; justify-content: space-between; }
  header { display: flex; justify-content: space-between; align-items: center; }
  h1 { font-size: 84px; line-height: 0.9; font-stretch: var(--poster-width); font-weight: var(--poster-weight); text-transform: uppercase; }
  .record { display: flex; align-items: center; gap: 20px; padding: 18px 40px 18px 32px; background: var(--accent-primary); border: 4px solid var(--ink); border-radius: 22px; box-shadow: 8px 8px 0 var(--ink); font-size: 44px; font-weight: 600; }
  .record i { width: 40px; height: 40px; border-radius: 50%; background: var(--accent-record); }
  p { font-size: 148px; line-height: 0.95; letter-spacing: -0.02em; font-stretch: 75%; font-weight: 800; }
  p span { display: block; font-weight: 300; }
  svg { display: block; width: 1072px; fill: var(--voice); }
</style>
<header><h1>Takes</h1><div class="record"><i></i>Record</div></header>
<p>Say it now.<span>Sort it later.</span></p>
<svg viewBox="0 0 1072 ${(ROWS * 2 + 1) * PITCH}">${dots.filter(Boolean).join("")}</svg>`);
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: "public/share.png" });
await browser.close();

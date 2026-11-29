// Generates the Reins brand assets from one geometry source.
// Run: node docs/assets/brand/build.mjs   (needs scripts/capture deps: playwright-core + local Edge)
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync, copyFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..", "..");
const pub = path.join(root, "apps/control/web/public");
const review = process.env.REVIEW_DIR ?? "C:/Users/kvsud/AppData/Local/Temp/opencode/ui-review";
mkdirSync(review, { recursive: true });

const CORAL = "#ff6542";
const INK = "#120c0a";
const WHITE = "#fbfaf9";
const BLACK = "#030302";

/* ------------------------------------------------------------ geometry (10×10 cell grid) */
// Final mark, concept B "held throttle": a machined R. Stem + bowl with a clipped corner and a
// square counter; the leg is a slider track whose grip is pulled back against the stem.
export const MARK = {
  body: "M0 0H8L10 2V6H2V10H0Z M2 2V4H8V2Z",
  track: "M6 8H10V9H6Z",
  grip: "M3 7H6V10H3Z",
};

// Concept A "rein loop": two reins converge into a held loop with a knob.
const CONCEPT_A = {
  body: "M1 0H3V4H4V5H6V4H7V0H9V5H8V6H2V5H1Z M2 6H8V10H2Z M4 7.5V8.5H6V7.5Z",
  grip: "M4 7.5H6V8.5H4Z",
};
// Concept C "20% grip": a split traffic bar with the coral grip holding the first 20%.
const CONCEPT_C = {
  body: "M0 3H10V7H0Z M3 4V6H9V4Z",
  grip: "M0 3H2V7H0Z",
};

// Modular block letters on a 5×5 grid (same as the landing footer sign-off).
const LETTERS = [
  "M0 0H4L5 1V2L4 3L5 4V5H4V4.4L2.6 3H1V5H0Z M1 1H4V2H1Z",
  "M0.6 0H5V1H1V2H4V3H1V4H5V5H0V0.6Z",
  "M0 0H5V1H3V4H5V5H0V4H2V1H0Z",
  "M0 0H1.4L4 3.2V0H5V5H3.6L1 1.8V5H0Z",
  "M1 0H5V1H1V2H4L5 3V4L4 5H0V4H4V3H1L0 2V1Z",
];

const markGroup = (m, fg, accent) =>
  `<path fill-rule="evenodd" fill="${fg}" d="${m.body}"/>` +
  (m.track ? `<path fill="${fg}" d="${m.track}"/>` : "") +
  `<path fill="${accent}" d="${m.grip}"/>`;

const svg = (vb, inner, extra = "") =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" ${extra} shape-rendering="geometricPrecision">${inner}</svg>\n`;

const wordmark = (fg, x, y, s) =>
  `<g transform="translate(${x} ${y}) scale(${s})" fill="${fg}">` +
  LETTERS.map((d, i) => `<path fill-rule="evenodd" transform="translate(${i * 6} 0)" d="${d}"/>`).join("") +
  `</g>`;

// Lockup: 10-unit mark, 3.2-unit gap, wordmark at 1.2× (6 units tall) centred on the mark.
const LOCK_W = 10 + 3.2 + 29 * 1.2;
const lockup = (fg, accent) => svg(`0 0 ${LOCK_W} 10`, markGroup(MARK, fg, accent) + wordmark(fg, 13.2, 2, 1.2), `role="img" aria-label="Reins"`);

// Favicon: eclipse-black tile, 1-cell inset, white mark, coral grip.
const favicon = svg(
  "0 0 14 14",
  `<rect width="14" height="14" rx="2.5" fill="${BLACK}"/><g transform="translate(2 2)">${markGroup(MARK, WHITE, CORAL)}</g>`,
);

/* ------------------------------------------------------------ write SVGs */
const files = {
  "reins-mark.svg": svg("0 0 10 10", markGroup(MARK, "currentColor", "currentColor"), `role="img" aria-label="Reins"`),
  "reins-mark-color.svg": svg("0 0 10 10", markGroup(MARK, WHITE, CORAL), `role="img" aria-label="Reins"`),
  "reins-logo.svg": lockup(WHITE, CORAL),
  "reins-logo-dark.svg": lockup(INK, INK),
  "favicon.svg": favicon,
};
for (const [name, body] of Object.entries(files)) writeFileSync(path.join(here, name), body);
copyFileSync(path.join(here, "favicon.svg"), path.join(pub, "favicon.svg"));

/* ------------------------------------------------------------ renders */
const require = createRequire(path.join(root, "scripts/capture/package.json"));
const { chromium } = require("playwright-core");
const fontDir = pathToFileURL(path.join(root, "apps/control/web/node_modules")).href;
const fonts = `
@font-face{font-family:Inter;src:url(${fontDir}/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2) format("woff2");font-weight:100 900}
@font-face{font-family:GeistMono;src:url(${fontDir}/@fontsource/geist-mono/files/geist-mono-latin-500-normal.woff2) format("woff2");font-weight:500}`;

const browser = await chromium.launch({ channel: "msedge" });
async function shoot(html, w, h, out, opts = {}) {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: opts.scale ?? 1 });
  const tmp = path.join(review, `_tmp-${path.basename(out)}.html`);
  writeFileSync(tmp, `<!doctype html><meta charset="utf-8"><style>${fonts}html,body{margin:0}</style>${html}`);
  await page.goto(pathToFileURL(tmp).href);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: out, omitBackground: opts.transparent ?? false });
  await page.close();
}

const inline = (m, fg, accent, size) =>
  `<svg viewBox="0 0 10 10" width="${size}" height="${size}" style="display:block">${markGroup(m, fg, accent)}</svg>`;
const cell = (bg, content, label) =>
  `<div style="background:${bg};display:grid;place-items:center;gap:10px;padding:18px;box-shadow:0 0 0 1px #454442">${content}${label ? `<div style="font:500 11px GeistMono;color:${bg === CORAL ? INK : "#898580"};letter-spacing:.08em;text-transform:uppercase">${label}</div>` : ""}</div>`;
const sizesRow = (m, bg, fg, accent) =>
  `<div style="display:flex;align-items:end;gap:22px">${[16, 32, 64].map((s) => inline(m, fg, accent, s)).join("")}</div>`;

// concepts + final sheet
const concepts = [
  ["A · rein loop", CONCEPT_A],
  ["B · held throttle (chosen)", MARK],
  ["C · 20% grip", CONCEPT_C],
];
const sheet = `
<body style="background:#151513;color:${WHITE};font-family:Inter;padding:48px;width:1500px;box-sizing:border-box">
<div style="font:500 12px GeistMono;letter-spacing:.1em;color:#898580;text-transform:uppercase">Reins · mark exploration</div>
<h1 style="font:500 40px/1.1 Inter;letter-spacing:-.025em;margin:10px 0 32px">Three concepts. B holds the line.</h1>
<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:12px">
${concepts
  .map(
    ([label, m]) => `<div style="display:grid;gap:12px">
  ${cell(BLACK, inline(m, WHITE, CORAL, 200), label)}
  <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
    ${cell(BLACK, sizesRow(m, BLACK, WHITE, WHITE), "one colour")}
    ${cell(CORAL, sizesRow(m, CORAL, INK, INK), "on coral")}
  </div></div>`,
  )
  .join("")}
</div>
<h2 style="font:500 28px Inter;letter-spacing:-.025em;margin:48px 0 18px">Final: 16 · 32 · 64 · 256 px</h2>
<div style="display:grid;grid-template-columns:2fr 1fr;gap:12px">
  ${cell(BLACK, `<div style="display:flex;align-items:end;gap:36px">${[16, 32, 64, 256].map((s) => inline(MARK, WHITE, CORAL, s)).join("")}</div>`, "on eclipse black")}
  ${cell(CORAL, `<div style="display:flex;align-items:end;gap:28px">${[16, 32, 64, 160].map((s) => inline(MARK, INK, INK, s)).join("")}</div>`, "on coral, one colour")}
</div>
<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:12px;margin-top:12px">
  ${cell(BLACK, `<img src="${pathToFileURL(path.join(here, "reins-logo.svg")).href}" height="56">`, "lockup · light on dark")}
  ${cell(CORAL, `<img src="${pathToFileURL(path.join(here, "reins-logo-dark.svg")).href}" height="56">`, "lockup · on coral")}
  ${cell("#fbfaf9", `<img src="${pathToFileURL(path.join(here, "reins-logo-dark.svg")).href}" height="56">`, "")}
</div>
<p style="font:500 14px/1.6 Inter;color:#b6b2af;max-width:900px;margin-top:28px">
B is a machined R: square counter, clipped corner, and a leg that is a slider track with its grip pulled back to the stem —
a throttle being held. Solid silhouette survives 16 px; the grip reads as a separate block in one colour; coral grip in colour.
A turns to mush below 32 px; C reads as a battery or progress bar.</p>
</body>`;
await shoot(sheet, 1500, 1320, path.join(here, "logo-sheet.png"));
copyFileSync(path.join(here, "logo-sheet.png"), path.join(review, "logo-sheet.png"));

// favicon PNGs
for (const s of [32, 180]) {
  await shoot(`<img src="${pathToFileURL(path.join(here, "favicon.svg")).href}" width="${s}" height="${s}" style="display:block">`, s, s, path.join(pub, `favicon-${s}.png`), { transparent: true });
  copyFileSync(path.join(pub, `favicon-${s}.png`), path.join(here, `favicon-${s}.png`));
}
copyFileSync(path.join(pub, "favicon-180.png"), path.join(pub, "apple-touch-icon.png"));

// OG card 1200×630
const og = `
<body style="width:1200px;height:630px;background:${BLACK};overflow:hidden;position:relative;font-family:Inter;color:${WHITE}">
  <div style="position:absolute;left:50%;top:560px;width:2000px;height:2000px;margin-left:-1000px;border-radius:50%;background:rgba(5,77,77,.45);filter:blur(120px)"></div>
  <div style="position:absolute;left:50%;top:478px;width:1820px;height:1820px;margin-left:-910px;border-radius:50%;background:rgba(255,101,66,.5);filter:blur(70px)"></div>
  <div style="position:absolute;left:50%;top:500px;width:1806px;height:1806px;margin-left:-903px;border-radius:50%;background:#ff7a52;filter:blur(6px)"></div>
  <div style="position:absolute;left:50%;top:503px;width:1800px;height:1800px;margin-left:-900px;border-radius:50%;background:${BLACK};box-shadow:0 -1px 0 rgba(255,255,255,.85)"></div>
  <div style="position:absolute;inset:0;background:repeating-linear-gradient(to bottom,rgba(3,3,2,.5) 0 1px,transparent 1px 3px)"></div>
  <div style="position:absolute;left:72px;top:64px"><img src="${pathToFileURL(path.join(here, "reins-logo.svg")).href}" height="44"></div>
  <div style="position:absolute;right:72px;top:74px;font:500 14px GeistMono;letter-spacing:.1em;color:#898580;text-transform:uppercase">Track 03 · TOGGLEWARS</div>
  <h1 style="position:absolute;left:72px;top:170px;margin:0;font:500 92px/0.98 Inter;letter-spacing:-.03em;width:1000px">Let a bad prompt<br>roll itself back.</h1>
  <div style="position:absolute;left:72px;top:390px;display:flex;align-items:center;gap:12px;font:500 18px GeistMono;color:${WHITE};padding:10px 18px;border-radius:999px;box-shadow:0 0 0 1px rgba(251,250,249,.2);background:rgba(255,255,255,.05)">
    <span style="width:8px;height:8px;border-radius:50%;background:${CORAL};box-shadow:0 0 10px ${CORAL}"></span>Built on self-hosted Flagsmith</div>
</body>`;
await shoot(og, 1200, 630, path.join(here, "og-card.png"));
copyFileSync(path.join(here, "og-card.png"), path.join(pub, "og-card.png"));
copyFileSync(path.join(here, "og-card.png"), path.join(review, "logo-og-card.png"));

await browser.close();
console.log("brand assets written");

#!/usr/bin/env node
/**
 * Silent 1920×1080 walkthrough of the live Reins stack, paced to docs/demo-script.md.
 *
 *   node scripts/capture/walkthrough.mjs            # record + encode
 *   OUT_DIR=... node scripts/capture/walkthrough.mjs
 *
 * Logs into Flagsmith and Langfuse in a throwaway page of the same browser context BEFORE recording
 * (credentials from the repo-root .env.local, never printed). Page loads on other sites are recorded
 * but cut out of the final video, so nothing loads on camera. Output: reins-walkthrough.mp4 (H.264,
 * 30 fps, no audio) + reins-walkthrough-timings.json with each block's start time in the final video.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { flagsmithAdmin, launchEdge, loadEnv, requireEnv, sleep } from "./lib/shared.mjs";

const OUT = process.env.OUT_DIR ?? "C:/Users/kvsud/AppData/Local/Temp/opencode/video";
const RAW = path.join(OUT, "raw");
const SITE = "https://reins-control.fly.dev";
const FS = "https://reins-flagsmith.fly.dev";
const LF = "https://reins-langfuse.fly.dev";
const LF_TRACE = `${LF}/project/reins-demo/traces/d19965aca953990fdcc945ebaf49059e`;
const LF_PROMPT = `${LF}/project/reins-demo/prompts/support_bot`;
const PR = "https://github.com/sudhersankv/knock-knock/pull/1";
const REPO = "https://github.com/sudhersankv/reins";
const W = 1920;
const H = 1080;

// Hold times in seconds (screen time per script line at ~140 wpm, including the scroll into it).
const HOLD = {
  S: 28,
  T_proof: 10,
  T_split: 22,
  A_rollout: 18,
  A_list: 9,
  A_detail_top: 9,
  A_detail_mid: 9,
  A_detail_low: 9,
  A_flagsmith: 9,
  A_lf_prompts: 8,
  A_langfuse: 14,
  R_experiment: 13,
  R_selfhost: 8,
  R_pr: 9,
  R_repo: 6,
  R_signoff: 6,
};

const env = loadEnv();
requireEnv(env, ["FLAGSMITH_ADMIN_EMAIL", "FLAGSMITH_ADMIN_PASSWORD", "LANGFUSE_ADMIN_EMAIL", "LANGFUSE_ADMIN_PASSWORD", "FLAGSMITH_API_URL", "FLAGSMITH_ADMIN_API_KEY"]);
const devEnv = (await flagsmithAdmin(env).apiList("environments/?project=1")).find((e) => e.name === "Development");
const FS_FEATURE = `${FS}/project/1/environment/${devEnv.api_key}/features?feature=37`;

rmSync(RAW, { recursive: true, force: true });
mkdirSync(RAW, { recursive: true });

/* ------------------------------------------------------------------ browser */
const browser = await launchEdge();
const context = await browser.newContext({
  viewport: { width: W, height: H },
  colorScheme: "dark",
  recordVideo: { dir: RAW, size: { width: W, height: H } },
});

// Cursor overlay, re-created on every document.
await context.addInitScript(() => {
  const install = () => {
    if (document.getElementById("__wt_cursor")) return;
    const c = document.createElement("div");
    c.id = "__wt_cursor";
    c.innerHTML =
      '<svg width="18" height="22" viewBox="0 0 18 22"><path d="M1.5 1.5 L1.5 17 L5.6 13.2 L8.4 19.6 L11.2 18.4 L8.5 12.2 L14 12.2 Z" fill="#fbfaf9" stroke="#030302" stroke-width="1.4" stroke-linejoin="round"/></svg>';
    Object.assign(c.style, {
      position: "fixed", left: "0", top: "0", zIndex: "2147483647", pointerEvents: "none",
      transform: `translate(${window.__wtX ?? 960}px, ${window.__wtY ?? 540}px)`,
      filter: "drop-shadow(0 2px 3px rgba(0,0,0,.45))", transition: "scale 150ms ease",
    });
    document.documentElement.appendChild(c);
  };
  window.__wtSet = (x, y) => {
    window.__wtX = x; window.__wtY = y;
    install();
    document.getElementById("__wt_cursor").style.transform = `translate(${x}px, ${y}px)`;
  };
  window.__wtMove = (x, y, ms) =>
    new Promise((resolve) => {
      install();
      const el = document.getElementById("__wt_cursor");
      const x0 = window.__wtX ?? 960, y0 = window.__wtY ?? 540, t0 = performance.now();
      const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
      const step = (now) => {
        const k = Math.min(1, (now - t0) / ms), e = ease(k);
        window.__wtX = x0 + (x - x0) * e; window.__wtY = y0 + (y - y0) * e;
        el.style.transform = `translate(${window.__wtX}px, ${window.__wtY}px)`;
        k < 1 ? requestAnimationFrame(step) : resolve();
      };
      requestAnimationFrame(step);
    });
  window.__wtPress = () => {
    const el = document.getElementById("__wt_cursor");
    el.style.scale = "0.82";
    setTimeout(() => (el.style.scale = "1"), 150);
  };
  window.__wtScroll = (y, ms) =>
    new Promise((resolve) => {
      const y0 = window.scrollY, t0 = performance.now();
      const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
      const step = (now) => {
        const k = Math.min(1, (now - t0) / ms);
        window.scrollTo(0, y0 + (y - y0) * ease(k));
        k < 1 ? requestAnimationFrame(step) : resolve();
      };
      requestAnimationFrame(step);
    });
  document.addEventListener("DOMContentLoaded", install);
  const st = document.createElement("style");
  st.textContent = "html{scroll-behavior:auto!important}";
  document.addEventListener("DOMContentLoaded", () => document.head.appendChild(st));
});

/* ------------------------------------------------------------------ logins (not part of the video) */
const prep = await context.newPage();
await prep.goto(`${FS}/`, { waitUntil: "load" });
await prep.locator('input[name="email"], input[type="email"]').first().waitFor({ timeout: 60000 });
await prep.locator('input[name="email"], input[type="email"]').first().fill(env.FLAGSMITH_ADMIN_EMAIL);
await prep.locator('input[type="password"]').first().fill(env.FLAGSMITH_ADMIN_PASSWORD);
await prep.keyboard.press("Enter");
await prep.waitForURL((u) => !/login|signup/.test(u.pathname) && u.pathname !== "/", { timeout: 60000 }).catch(() => {});
await sleep(3000);
await prep.goto(FS_FEATURE, { waitUntil: "load" });
await prep.getByText("Health", { exact: true }).first().waitFor({ timeout: 60000 });

await prep.goto(`${LF}/`, { waitUntil: "load" });
await prep.locator('input[type="email"], input[name="email"]').first().waitFor({ timeout: 60000 });
await prep.locator('input[type="email"], input[name="email"]').first().fill(env.LANGFUSE_ADMIN_EMAIL);
await prep.locator('input[type="password"]').first().fill(env.LANGFUSE_ADMIN_PASSWORD);
await prep.keyboard.press("Enter");
await prep.getByText("Organizations").first().waitFor({ timeout: 60000 }).catch(() => {});
await sleep(2000);
await dismissLangfuseBanners(prep);
await prep.goto(LF_PROMPT, { waitUntil: "load" });
await prep.getByText("production").first().waitFor({ timeout: 60000 });
await dismissLangfuseBanners(prep);
await prep.goto(LF_TRACE, { waitUntil: "load" });
await prep.getByText("variant:concise").first().waitFor({ timeout: 60000 });
await dismissLangfuseBanners(prep);
// warm the GitHub pages and the console data
await prep.goto(PR, { waitUntil: "load" });
await prep.goto(REPO, { waitUntil: "load" });
await prep.goto(`${SITE}/#/console?demo=1`, { waitUntil: "load" });
await prep.getByText(/0\.14 vs 1\.00/).first().waitFor({ timeout: 60000 });
await prep.close();

/* ------------------------------------------------------------------ recording helpers */
const page = await context.newPage();
const T0 = Date.now();
const now = () => (Date.now() - T0) / 1000;
const cuts = []; // [start, end] seconds of raw video to drop
const marks = {}; // block -> raw seconds
let cutStart = null;
const beginCut = () => (cutStart = now());
const endCut = async () => {
  await sleep(250);
  cuts.push([cutStart, now()]);
  cutStart = null;
};
const mark = (k) => (marks[k] = now());
let cur = { x: 960, y: 620 };

async function restoreCursor() {
  await page.evaluate(({ x, y }) => window.__wtSet(x, y), cur);
}
async function moveTo(x, y, ms = 900) {
  await page.evaluate(([a, b, c]) => window.__wtMove(a, b, c), [x, y, ms]);
  await page.mouse.move(x, y);
  cur = { x, y };
}
async function moveToEl(locator, ms = 900, dx = 0, dy = 0) {
  const b = await locator.boundingBox();
  await moveTo(b.x + b.width / 2 + dx, b.y + b.height / 2 + dy, ms);
}
async function click(locator, ms = 900) {
  await moveToEl(locator, ms);
  await sleep(250);
  await page.evaluate(() => window.__wtPress());
  await sleep(120);
  await page.mouse.down();
  await page.mouse.up();
}
async function scrollTo(y, ms = 1500) {
  await page.evaluate(([a, b]) => window.__wtScroll(a, b), [Math.max(0, y), ms]);
}
async function topOf(selector, offset = 0) {
  return page.evaluate(([s, o]) => document.querySelector(s).getBoundingClientRect().top + window.scrollY + o, [selector, offset]);
}
async function hold(seconds, since) {
  const left = since + seconds - now();
  if (left > 0) await sleep(left * 1000);
}
async function gotoCut(url, ready) {
  beginCut();
  await page.goto(url, { waitUntil: "load" });
  await ready();
  await restoreCursor();
}
async function dismissLangfuseBanners(p) {
  for (let i = 0; i < 4; i++) {
    const closers = p.locator('button:has(svg.lucide-x), button[aria-label="Close"], button[aria-label="Dismiss"]');
    const n = await closers.count().catch(() => 0);
    let clicked = false;
    for (let j = 0; j < n; j++) {
      const btn = closers.nth(j);
      const box = await btn.boundingBox().catch(() => null);
      if (!box) continue;
      // only banner / tip close buttons: left sidebar card, top banners, the empty-io tip
      const inSidebarCard = box.x < 200 && box.y > 560 && box.y < 960;
      const inTopBanner = box.y > 90 && box.y < 230 && box.x > 1600;
      const inTip = box.x > 1850 && box.y > 700 && box.y < 900;
      if (inSidebarCard || inTopBanner || inTip) {
        await btn.click().catch(() => {});
        clicked = true;
        await sleep(400);
        break;
      }
    }
    if (!clicked) break;
  }
}

/* ------------------------------------------------------------------ the walkthrough */
// S — home page first screen
await gotoCut(`${SITE}/`, async () => {
  await page.evaluate(() => document.fonts.ready);
  await page.getByText("$99 a month").first().waitFor();
  await sleep(1500);
});
await endCut();
mark("S");
let t = now();
await sleep(6000);
await moveToEl(page.getByText("$24 per seat per month").first(), 1400, -60);
await sleep(5000);
await moveToEl(page.getByText("$99 a month").first(), 1400);
await sleep(6000);
await moveTo(1300, 860, 1400);
await hold(HOLD.S, t);

// T — proof (rollback tab), then the Flagsmith / Reins table
mark("T");
t = now();
await scrollTo(await topOf("#proof", 30), 1600);
await hold(HOLD.T_proof, t);
mark("T_split");
t = now();
await scrollTo(await topOf("#how", 40), 1600);
await hold(HOLD.T_split, t);

// A — how a rollout goes
mark("A");
t = now();
await scrollTo(await topOf(".lp-rollout", 40), 1600);
await hold(HOLD.A_rollout, t);

// console list
await click(page.locator(".lp-nav").getByRole("link", { name: "Open live console" }));
beginCut();
await page.getByText(/0\.14 vs 1\.00/).first().waitFor({ timeout: 60000 });
await sleep(800);
await endCut();
mark("A_list");
t = now();
await sleep(1500);
await moveToEl(page.getByText(/0\.14 vs 1\.00/).first(), 1200);
await hold(HOLD.A_list - 1.2, t);

// ai_live_demo detail
await click(page.getByText("ai_live_demo", { exact: true }).first());
beginCut();
await page.getByText(/Reins rolled back/).first().waitFor({ timeout: 60000 });
await sleep(1200);
await endCut();
mark("A_detail");
t = now();
await moveTo(1300, 230, 1200);
await hold(HOLD.A_detail_top, t);
t = now();
await scrollTo(420, 1600);
await hold(HOLD.A_detail_mid, t);
t = now();
await scrollTo(10000, 1600);
await hold(HOLD.A_detail_low, t);

// Flagsmith Health tab
await gotoCut(FS_FEATURE, async () => {
  await page.getByText("Health", { exact: true }).first().waitFor({ timeout: 60000 });
  await sleep(2000);
});
await endCut();
mark("A_flagsmith");
t = now();
await sleep(600);
await click(page.getByText("Health", { exact: true }).first(), 1000);
await page.getByText(/quality 0\.139 vs 1/).first().waitFor({ timeout: 30000 });
await sleep(600);
await moveToEl(page.getByText(/quality 0\.139 vs 1/).first(), 1000, 120, 26);
await hold(HOLD.A_flagsmith, t);

// Langfuse prompt versions
await gotoCut(LF_PROMPT, async () => {
  await page.getByText("production").first().waitFor({ timeout: 60000 });
  await page.getByText("You are the").first().waitFor({ timeout: 60000 });
  await sleep(1500);
  await dismissLangfuseBanners(page);
  await sleep(800);
});
await endCut();
mark("A_lf_prompts");
t = now();
await sleep(600);
await moveToEl(page.getByText("ws8b-probe").first(), 1100, 40, 0);
await hold(HOLD.A_lf_prompts, t);

// Langfuse trace
await gotoCut(LF_TRACE, async () => {
  await page.getByText("variant:concise").first().waitFor({ timeout: 60000 });
  await sleep(1500);
  await dismissLangfuseBanners(page);
  await sleep(800);
});
await endCut();
mark("A_langfuse");
t = now();
await sleep(500);
await moveToEl(page.getByText("variant:concise").first(), 1100, 0, 22);
await sleep(4500);
await moveToEl(page.getByText("prompt_ref").first(), 1200, 60, 12);
await hold(HOLD.A_langfuse, t);

// R — experiment tab on the home page
await gotoCut(`${SITE}/`, async () => {
  await page.evaluate(() => document.fonts.ready);
  await page.getByText("$99 a month").first().waitFor();
  const y = await topOf("#proof", 30);
  await page.evaluate((yy) => window.scrollTo(0, yy), y);
  await sleep(1500);
});
await endCut();
mark("R");
t = now();
await sleep(700);
await click(page.getByRole("tab", { name: "Experiment" }), 1000);
await sleep(1000);
await moveTo(1500, 900, 1400);
await hold(HOLD.R_experiment, t);

mark("R_selfhost");
t = now();
await scrollTo(await topOf("#self-host", 20), 1700);
await moveToEl(page.getByText("migrate-ai-config-to-flagsmith").first(), 1200);
await hold(HOLD.R_selfhost, t);

// knock-knock PR
await gotoCut(PR, async () => {
  await page.getByText("Move hard-coded AI settings").first().waitFor({ timeout: 60000 });
  await sleep(1500);
});
await endCut();
mark("R_pr");
t = now();
await sleep(1500);
await moveToEl(page.getByRole("table").first(), 1300, 0, -40);
await hold(HOLD.R_pr, t);

// Reins repo README
await gotoCut(REPO, async () => {
  await page.locator("article.markdown-body").first().waitFor({ timeout: 60000 });
  await sleep(1500);
});
await endCut();
mark("R_repo");
t = now();
await sleep(1000);
await scrollTo(await topOf("article.markdown-body", -150), 1700);
await hold(HOLD.R_repo, t);

// coral sign-off
await gotoCut(`${SITE}/`, async () => {
  await page.evaluate(() => document.fonts.ready);
  await page.getByText("$99 a month").first().waitFor();
  const y = await topOf(".lp-horizon", 0);
  await page.evaluate((yy) => window.scrollTo(0, yy), y);
  await sleep(1500);
});
await endCut();
mark("R_signoff");
t = now();
await sleep(400);
await scrollTo(100000, 1800);
await hold(HOLD.R_signoff, t);
const END = now();

await page.close();
const rawPath = await page.video().path();
await context.close();
await browser.close();

/* ------------------------------------------------------------------ encode */
// Merge cuts, keep [first mark, END].
const keep = [];
let pos = marks.S;
for (const [a, b] of cuts.filter(([, b]) => b > marks.S).sort((x, y) => x[0] - y[0])) {
  if (a > pos) keep.push([pos, a]);
  pos = Math.max(pos, b);
}
keep.push([pos, END]);
const outT = (raw) => {
  let acc = 0;
  for (const [a, b] of keep) {
    if (raw >= a && raw <= b) return acc + (raw - a);
    if (raw > b) acc += b - a;
  }
  return acc;
};
const sel = keep.map(([a, b]) => `between(t,${a.toFixed(3)},${b.toFixed(3)})`).join("+");
const mp4 = path.join(OUT, "reins-walkthrough.mp4");
execFileSync(
  "ffmpeg",
  ["-y", "-loglevel", "error", "-i", rawPath, "-an", "-vf", `fps=30,select='${sel}',setpts=N/30/TB,scale=${W}:${H}`,
    "-c:v", "libx264", "-preset", "slow", "-crf", "16", "-pix_fmt", "yuv420p", "-r", "30", "-movflags", "+faststart", mp4],
  { stdio: "inherit" },
);
const timings = Object.fromEntries(Object.entries(marks).map(([k, v]) => [k, Math.round(outT(v) * 10) / 10]));
timings.END = Math.round(outT(END) * 10) / 10;
writeFileSync(path.join(OUT, "reins-walkthrough-timings.json"), JSON.stringify(timings, null, 2));
console.log(JSON.stringify(timings));
if (!existsSync(mp4)) process.exit(1);

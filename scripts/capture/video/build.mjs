/**
 * WS14 — build the SILENT demo cut (reins-demo-silent.mp4) from docs/demo-script.md.
 *
 *   node scripts/capture/video/build.mjs
 *
 * Everything lands in %TEMP%\opencode\video (workdir, printed at the end):
 * slides/captions rendered by Playwright (local Edge, Plex fonts from the console build),
 * segments cut by ffmpeg, concatenated to 1280×720 30 fps H.264 + silent AAC.
 * The cut is fully reproducible from docs/assets + this file.
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, writeFileSync, readdirSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { launchEdge } from "../lib/shared.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(here, "..", "..", "..");
const ASSETS = path.join(REPO, "docs", "assets");
const WORK = path.join(os.tmpdir(), "opencode", "video");
const D = (p) => path.join(WORK, p);

mkdirSync(D("slides"), { recursive: true });
mkdirSync(D("fonts"), { recursive: true });
mkdirSync(D("seg"), { recursive: true });

// ---- timings (seconds) -----------------------------------------------------
const SCENES = [
  { id: "s1", dur: 10.0 },
  { id: "s2", dur: 14.0 },
  { id: "s3", dur: 16.0 },
  { id: "s4", dur: 14.0 },
  { id: "s5", dur: 16.0 },
  { id: "s6", dur: 29.65 }, // 165.42s of webm at ×6 (27.57) + 2.08 realtime
  { id: "s7a", dur: 2.0 }, // freeze on the red verdict
  { id: "s7b", dur: 4.0 }, // "Automatic rollback applied" appears
  { id: "s7c", dur: 16.0 }, // Flagsmith Health tab
  { id: "s8", dur: 17.0 },
  { id: "s9", dur: 13.0 },
  { id: "s10", dur: 13.0 },
  { id: "s11", dur: 10.0 },
];
const WEBM = {
  start0: 0.5, // scene 5 begins
  speedFrom: 16.5, // scene 6 begins (×6)
  speedTo: 181.92, // ×6 ends here…
  realtimeTo: 184.0, // …then realtime until the red verdict frame
  rollbackFrom: 186.0, // audit gains "Automatic rollback applied"
  rollbackTo: 190.0,
};

// ---- assets ----------------------------------------------------------------
const distAssets = path.join(REPO, "apps", "control", "web", "dist", "assets");
for (const f of readdirSync(distAssets)) {
  if (/ibm-plex-(sans|mono)-latin-(400|600)-normal.*\.woff2$/.test(f)) {
    copyFileSync(path.join(distAssets, f), D(path.join("fonts", f)));
  }
}
const FONTS = readdirSync(D("fonts")).filter((f) => f.endsWith(".woff2"));
const fontFile = (family, weight) =>
  FONTS.find((f) => f.includes(family) && f.includes(`${weight}-normal`));
const FONT_CSS = `
  @font-face { font-family: 'Plex Sans'; font-weight: 400; src: url('../fonts/${fontFile("sans", 400)}') format('woff2'); }
  @font-face { font-family: 'Plex Sans'; font-weight: 600; src: url('../fonts/${fontFile("sans", 600)}') format('woff2'); }
  @font-face { font-family: 'Plex Mono'; font-weight: 400; src: url('../fonts/${fontFile("mono", 400)}') format('woff2'); }
  @font-face { font-family: 'Plex Mono'; font-weight: 600; src: url('../fonts/${fontFile("mono", 600)}') format('woff2'); }
`;

const C = {
  bg: "#161920",
  surface: "#1f242e",
  surface2: "#262c38",
  fg: "#e9ebf0",
  muted: "#a7b0bf",
  faint: "#6d7787",
  border: "#313947",
  cyan: "#5ad7e8",
  green: "#45d690",
  amber: "#e0b054",
  red: "#e0655e",
};

const baseCss = `
  ${FONT_CSS}
  * { box-sizing: border-box; margin: 0; }
  html, body { width: 1280px; height: 720px; }
  body { background: ${C.bg}; color: ${C.fg}; font-family: 'Plex Sans', sans-serif; }
  .mono { font-family: 'Plex Mono', monospace; font-variant-numeric: tabular-nums; }
  .brand { position: absolute; top: 28px; left: 40px; font-weight: 600; font-size: 22px; letter-spacing: .01em; }
  .brand span { color: ${C.faint}; font-weight: 400; font-size: 13px; text-transform: uppercase; letter-spacing: .12em; margin-left: 10px; }
  .caption { position: absolute; left: 0; right: 0; bottom: 34px; display: flex; justify-content: center; }
  .caption > div { background: rgba(16,19,25,.82); border: 1px solid ${C.border}; border-radius: 6px;
    padding: 10px 22px; font-size: 24px; color: ${C.fg}; }
`;

// ---- slide HTML -------------------------------------------------------------
const slides = {
  "slide-01": `
    <div class="brand">Reins <span>console</span></div>
    <div style="position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;padding:0 90px;gap:26px;">
      <div style="font-size:52px;font-weight:600;line-height:1.15;max-width:1000px;">
        This AI support bot just got <span style="color:${C.cyan}">4&times; cheaper</span>.
      </div>
      <div style="font-size:34px;color:${C.red};font-weight:600;">It also started giving wrong answers.</div>
      <div style="display:flex;gap:14px;align-items:center;">
        <span class="mono" style="border:1px solid ${C.green};color:${C.green};border-radius:999px;padding:6px 16px;font-size:22px;">error rate 0.0%</span>
        <span style="color:${C.muted};font-size:22px;">Not a single error was thrown.</span>
      </div>
    </div>
    <div class="mono" style="position:absolute;right:40px;bottom:110px;color:${C.faint};font-size:15px;">simulated traffic · mock LLM</div>
    <div class="caption"><div>4&times; cheaper. Wrong answers. <span class="mono" style="color:${C.green}">Zero errors</span>.</div></div>`,

  "slide-02": `
    <div class="brand">Reins <span>the problem</span></div>
    <div style="position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;padding:0 90px;gap:30px;">
      <div class="mono" style="color:${C.faint};font-size:16px;letter-spacing:.12em;text-transform:uppercase;">Why this exists</div>
      ${[
        ["LLM regressions are silent", "answers get worse, slower or pricier without a single exception"],
        ["Every prompt change is a redeploy", "prompts and models change weekly"],
        ["“Prompt text in a flag is live-coding in production”", "Flagsmith's own blog"],
      ]
        .map(
          ([h, s]) => `
        <div style="border-left:3px solid ${C.red};padding-left:24px;">
          <div style="font-size:34px;font-weight:600;">${h}</div>
          <div style="font-size:21px;color:${C.muted};margin-top:6px;">${s}</div>
        </div>`,
        )
        .join("")}
    </div>
    <div class="caption"><div>Prompts change weekly. Regressions stay silent.</div></div>`,

  "slide-03": `
    <div class="brand">Reins <span>how it works</span></div>
    <div style="position:absolute;top:70px;left:0;right:0;text-align:center;">
      <div style="font-size:44px;font-weight:600;">Reins</div>
      <div style="font-size:21px;color:${C.muted};margin-top:4px;">Runtime control for AI agents on self-hosted Flagsmith</div>
    </div>
    <svg width="1280" height="450" viewBox="0 0 1280 450" style="position:absolute;top:170px;left:0;">
      <defs><marker id="a" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="${C.muted}"/></marker></defs>

      <!-- agent -->
      <rect x="40" y="180" width="220" height="120" rx="8" fill="${C.surface}" stroke="${C.border}"/>
      <text x="56" y="212" fill="${C.fg}" font-size="19" font-weight="600" font-family="Plex Sans">Your agent</text>
      <text x="56" y="240" fill="${C.faint}" font-size="14" font-family="Plex Mono">reins SDK</text>
      <text x="56" y="264" fill="${C.faint}" font-size="14" font-family="Plex Mono">flag → model, prompt,</text>
      <text x="56" y="284" fill="${C.faint}" font-size="14" font-family="Plex Mono">params · sticky sessions</text>

      <!-- control service -->
      <rect x="440" y="180" width="290" height="200" rx="8" fill="${C.surface}" stroke="${C.border}"/>
      <text x="456" y="212" fill="${C.fg}" font-size="19" font-weight="600" font-family="Plex Sans">Reins control service</text>
      <text x="456" y="244" fill="${C.faint}" font-size="14" font-family="Plex Mono">collector → guard loop (30 s)</text>
      <text x="456" y="268" fill="${C.faint}" font-size="14" font-family="Plex Mono">rollout state machine</text>
      <text x="456" y="300" fill="${C.faint}" font-size="14" font-family="Plex Mono">console — a named human</text>
      <text x="456" y="324" fill="${C.faint}" font-size="14" font-family="Plex Mono">approves every step up</text>
      <text x="456" y="356" fill="${C.cyan}" font-size="13" font-family="Plex Mono">rolls back on its own</text>

      <!-- flagsmith -->
      <rect x="880" y="40" width="360" height="340" rx="8" fill="${C.surface}" stroke="${C.border}"/>
      <text x="896" y="74" fill="${C.fg}" font-size="19" font-weight="600" font-family="Plex Sans">Flagsmith (self-hosted)</text>
      <text x="896" y="118" fill="${C.fg}" font-size="17" font-family="Plex Sans">multivariate flag</text>
      <text x="896" y="140" fill="${C.faint}" font-size="13" font-family="Plex Mono">control + candidate · weights</text>
      <line x1="896" y1="160" x2="1224" y2="160" stroke="${C.border}"/>
      <text x="896" y="192" fill="${C.fg}" font-size="17" font-family="Plex Sans">Experimentation</text>
      <text x="896" y="214" fill="${C.faint}" font-size="13" font-family="Plex Mono">quality / cost / latency events</text>
      <line x1="896" y1="234" x2="1224" y2="234" stroke="${C.border}"/>
      <text x="896" y="266" fill="${C.fg}" font-size="17" font-family="Plex Sans">Feature Health</text>
      <text x="896" y="288" fill="${C.red}" font-size="13" font-family="Plex Mono">unhealthy on rollback</text>
      <line x1="896" y1="308" x2="1224" y2="308" stroke="${C.border}"/>
      <text x="896" y="340" fill="${C.fg}" font-size="17" font-family="Plex Sans">Admin API</text>
      <text x="896" y="362" fill="${C.faint}" font-size="13" font-family="Plex Mono">weights · experiment lifecycle</text>

      <!-- arrows -->
      <line x1="262" y1="160" x2="876" y2="120" stroke="${C.muted}" stroke-width="1.5" marker-end="url(#a)"/>
      <text x="560" y="112" fill="${C.faint}" font-size="13" font-family="Plex Mono" text-anchor="middle">get config</text>

      <line x1="262" y1="250" x2="436" y2="250" stroke="${C.muted}" stroke-width="1.5" marker-end="url(#a)"/>
      <text x="349" y="228" fill="${C.faint}" font-size="13" font-family="Plex Mono" text-anchor="middle">runs</text>
      <text x="349" y="288" fill="${C.faint}" font-size="12" font-family="Plex Mono" text-anchor="middle">quality · cost</text>
      <text x="349" y="304" fill="${C.faint}" font-size="12" font-family="Plex Mono" text-anchor="middle">latency · errors</text>

      <line x1="732" y1="215" x2="876" y2="215" stroke="${C.muted}" stroke-width="1.5" marker-end="url(#a)"/>
      <text x="804" y="196" fill="${C.faint}" font-size="12" font-family="Plex Mono" text-anchor="middle">Admin API:</text>
      <text x="804" y="242" fill="${C.faint}" font-size="12" font-family="Plex Mono" text-anchor="middle">weights · rollback</text>

      <line x1="732" y1="330" x2="876" y2="330" stroke="${C.red}" stroke-width="1.5" marker-end="url(#a)"/>
      <text x="804" y="312" fill="${C.red}" font-size="12" font-family="Plex Mono" text-anchor="middle">Feature Health event</text>

      <text x="40" y="425" fill="${C.faint}" font-size="14" font-family="Plex Mono">optional: Langfuse (self-hosted) — prompt versions + traces tagged with the variant</text>
    </svg>
    <div class="caption"><div>Guardrails on quality, cost and latency. Rollback is automatic.</div></div>`,

  "slide-08": `
    <div class="brand">Reins <span>experiment mode</span></div>
    <div style="position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;padding:0 90px;gap:18px;">
      <div style="display:flex;align-items:center;gap:16px;">
        <div style="font-size:32px;font-weight:600;">Decided by Flagsmith Experimentation</div>
        <span class="mono" style="border:1px solid ${C.amber};color:${C.amber};border-radius:999px;padding:4px 12px;font-size:15px;">MOCK-LLM REHEARSAL</span>
      </div>
      <div style="color:${C.muted};font-size:19px;">ai_support_bot · concise prompt vs control · quality events from the Reins SDK, Bayesian engine picks the winner</div>
      <table class="mono" style="border-collapse:collapse;font-size:20px;background:${C.surface};border:1px solid ${C.border};border-radius:8px;overflow:hidden;">
        <tr style="color:${C.faint};font-size:15px;text-transform:uppercase;letter-spacing:.08em;">
          <td style="padding:12px 26px;">arm</td><td style="padding:12px 26px;text-align:right;">exposures</td>
          <td style="padding:12px 26px;text-align:right;">mean quality</td><td style="padding:12px 26px;text-align:right;">mean cost</td>
          <td style="padding:12px 26px;text-align:right;">p95</td>
        </tr>
        <tr><td style="padding:12px 26px;">control</td><td style="padding:12px 26px;text-align:right;">154</td>
          <td style="padding:12px 26px;text-align:right;">1.000</td><td style="padding:12px 26px;text-align:right;">$0.001014</td>
          <td style="padding:12px 26px;text-align:right;">283 ms</td></tr>
        <tr style="color:${C.cyan};"><td style="padding:12px 26px;">concise</td><td style="padding:12px 26px;text-align:right;">146</td>
          <td style="padding:12px 26px;text-align:right;">0.990</td><td style="padding:12px 26px;text-align:right;">$0.000679</td>
          <td style="padding:12px 26px;text-align:right;">233 ms</td></tr>
      </table>
      <div style="color:${C.muted};font-size:17px;">cost −33%, quality −0.01 — guardrails never fired. Shipping the winner is one approved click.</div>
    </div>
    <div class="caption"><div>Wins are decided by Flagsmith, not by vibes.</div></div>`,

  "slide-09": `
    <div class="brand">Reins <span>self-hosting</span></div>
    <div style="position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;padding:0 110px;gap:22px;">
      <div style="font-size:32px;font-weight:600;">The whole stack, one command, your Fly account</div>
      <div style="background:#10131a;border:1px solid ${C.border};border-radius:8px;padding:26px 30px;" class="mono">
        <div style="font-size:21px;"><span style="color:${C.green};">$</span> node scripts/deploy-fly.mjs --prefix acme --yes</div>
        <div style="margin-top:18px;font-size:18px;line-height:1.8;color:${C.muted};">
          <div><span style="color:${C.green};">✓</span> acme-flagsmith&nbsp;&nbsp;<span style="color:${C.cyan};">https://acme-flagsmith.fly.dev</span></div>
          <div><span style="color:${C.green};">✓</span> acme-control&nbsp;&nbsp;&nbsp;&nbsp;<span style="color:${C.cyan};">https://acme-control.fly.dev</span></div>
          <div><span style="color:${C.green};">✓</span> acme-pg&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;Fly Managed Postgres · databases flagsmith + reins</div>
        </div>
      </div>
      <div style="color:${C.muted};font-size:19px;">~10–15 min · idempotent · optional Langfuse with <span class="mono">--with-langfuse</span> — prompts and traces never leave your infrastructure.</div>
    </div>
    <div class="caption"><div>Self-hosted Flagsmith, control service and Langfuse — one command.</div></div>`,

  "slide-10": `
    <div class="brand">Reins <span>Track 04 agent skill</span></div>
    <div style="position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;padding:0 90px;gap:18px;">
      <div style="display:flex;align-items:center;gap:16px;">
        <div style="font-size:32px;font-weight:600;">migrate-ai-config-to-flagsmith</div>
        <span class="mono" style="background:${C.green};color:#0d1512;border-radius:6px;padding:5px 14px;font-size:19px;font-weight:600;">PARITY PASS 3/3</span>
      </div>
      <div style="color:${C.muted};font-size:19px;">Moves hard-coded prompts, model ids and params into Flagsmith — official CLI only, dev first, human approval before prod.</div>
      <table class="mono" style="border-collapse:collapse;font-size:20px;background:${C.surface};border:1px solid ${C.border};border-radius:8px;overflow:hidden;">
        <tr style="color:${C.faint};font-size:15px;text-transform:uppercase;letter-spacing:.08em;">
          <td style="padding:11px 24px;">mode</td><td style="padding:11px 24px;text-align:right;">success</td>
          <td style="padding:11px 24px;text-align:right;">median completion tokens</td>
        </tr>
        <tr><td style="padding:11px 24px;">with-skill · knock-knock (3 call sites)</td>
          <td style="padding:11px 24px;text-align:right;color:${C.green};">3/3 PASS</td>
          <td style="padding:11px 24px;text-align:right;">11,808</td></tr>
        <tr><td style="padding:11px 24px;">with-skill · small fixture</td>
          <td style="padding:11px 24px;text-align:right;color:${C.green};">2/2 PASS</td>
          <td style="padding:11px 24px;text-align:right;">3,013</td></tr>
        <tr><td style="padding:11px 24px;">without-skill baseline</td>
          <td style="padding:11px 24px;text-align:right;color:${C.red};">0/2 PASS</td>
          <td style="padding:11px 24px;text-align:right;">53,023</td></tr>
      </table>
      <div style="color:${C.muted};font-size:17px;">Scripted dry run: 14 CLI calls, 466 tokens of CLI output — every call <span class="mono">--json --jq</span>.</div>
    </div>
    <div class="caption"><div>Hard-coded prompts → Flagsmith in ~11.8k completion tokens.</div></div>`,

  "slide-11": `
    <div style="position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;align-items:center;gap:26px;">
      <div style="font-size:64px;font-weight:600;">Reins</div>
      <div style="font-size:26px;color:${C.muted};">Ship AI changes like you ship features.</div>
      <div class="mono" style="display:flex;flex-direction:column;gap:12px;font-size:21px;margin-top:14px;align-items:center;">
        <div><span style="color:${C.faint};">repo&nbsp;&nbsp;&nbsp;&nbsp;</span><span style="color:${C.cyan};">https://github.com/sudhersankv/reins</span></div>
        <div><span style="color:${C.faint};">console&nbsp;</span><span style="color:${C.cyan};">https://reins-control.fly.dev</span></div>
        <div style="color:${C.muted};margin-top:10px;font-size:18px;">Track 03 · Build on Open Source Flagsmith</div>
      </div>
    </div>`,
};

function box(x, y, w, h, title, lines) {
  return `
    <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8" fill="${C.surface}" stroke="${C.border}"/>
    <text x="${x + 16}" y="${y + 30}" fill="${C.fg}" font-size="19" font-weight="600" font-family="Plex Sans">${title}</text>
    ${lines
      .map(
        (l, i) =>
          `<text x="${x + 16}" y="${y + 58 + i * 24}" fill="${C.faint}" font-size="14" font-family="Plex Mono">${l}</text>`,
      )
      .join("")}`;
}
function arrow(x1, y1, x2, y2, label) {
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2 - 10;
  return `
    <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${C.muted}" stroke-width="1.5" marker-end="url(#a)"/>
    ${label ? `<text x="${mx}" y="${my}" fill="${C.faint}" font-size="13" font-family="Plex Mono" text-anchor="middle">${label}</text>` : ""}`;
}

// ---- caption overlays (transparent 1280×720, lower third) -------------------
function captionHtml(text) {
  return `<!doctype html><html><head><style>${baseCss}
    body { background: transparent; }</style></head><body>
    <div class="caption"><div>${text}</div></div></body></html>`;
}
const captions = {
  "cap-s4": captionHtml(`Each variant: model, prompt version, params. Prompt text lives in git.`),
  "cap-s5": captionHtml(`A named human starts the rollout — 5% of traffic first.`),
  "cap-s6": captionHtml(`Cheaper (×0.25), faster (×0.61), zero errors — and quality is quietly falling.`),
  "cap-s7a": captionHtml(`<span style="color:${C.red}">GUARDRAIL BREACH</span> — quality <span class="mono">0.453 vs 0.9</span>, threshold −0.10`),
  "cap-s7b": captionHtml(`Automatic rollback: candidate → <span class="mono">0%</span>. No human had to be awake.`),
  "cap-s7c": captionHtml(`Reported to Flagsmith Feature Health — <span class="mono">guardrail: quality 0.453 vs 0.9</span>`),
};
const cornerHtml = `<!doctype html><html><head><style>${baseCss}
  body { background: transparent; }</style></head><body>
  <div class="mono" style="position:absolute;top:60px;right:14px;background:rgba(16,19,25,.75);
    border:1px solid ${C.border};border-radius:5px;padding:4px 10px;color:${C.faint};font-size:13px;">
    simulated traffic · mock LLM</div></body></html>`;

// ---- render HTML → PNG -------------------------------------------------------
async function renderPngs() {
  const browser = await launchEdge();
  const jobs = [
    ...Object.entries(slides).map(([name, body]) => ({
      name: `${name}.png`,
      html: `<!doctype html><html><head><style>${baseCss}</style></head><body>${body}</body></html>`,
      dsf: 2,
    })),
    ...Object.entries(captions).map(([name, html]) => ({ name: `${name}.png`, html, dsf: 1 })),
    { name: "corner-mock.png", html: cornerHtml, dsf: 1 },
  ];
  for (const job of jobs) {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 720 },
      deviceScaleFactor: job.dsf,
      ...(job.dsf === 1 ? { omitBackground: true } : {}),
    });
    writeFileSync(D(`slides/${job.name}.html`), job.html);
    await page.goto(`file:///${D(`slides/${job.name}.html`).replaceAll("\\", "/")}`);
    await page.waitForTimeout(400); // let woff2 fonts load (local file, single-frame wait)
    await page.screenshot({ path: D(`slides/${job.name}`), ...(job.dsf === 1 ? { omitBackground: true } : {}) });
    await page.close();
    console.log(`rendered ${job.name}`);
  }
  await browser.close();
}

// ---- ffmpeg ------------------------------------------------------------------
const FF = (args) => execFileSync("ffmpeg", ["-hide_banner", "-y", ...args], { stdio: ["ignore", "ignore", "inherit"] });
const ENC = ["-c:v", "libx264", "-preset", "fast", "-crf", "19", "-pix_fmt", "yuv420p", "-r", "30", "-an"];

function segSlide(png, dur, out) {
  FF(["-loop", "1", "-framerate", "30", "-i", png, "-t", String(dur), "-vf", "scale=1280:720", ...ENC, out]);
}
function segKenBurns(png, dur, out, { zoomTo, cx, cy, caption }) {
  const frames = Math.round(dur * 30);
  const z = `min(zoom+${((zoomTo - 1) / frames).toFixed(6)},${zoomTo})`;
  const overlays = caption ? `,overlay=0:0` : "";
  const inputs = ["-loop", "1", "-framerate", "30", "-i", png];
  if (caption) inputs.push("-i", caption);
  FF([
    ...inputs,
    "-filter_complex",
    `[0:v]scale=1280:720,zoompan=z='${z}':x='(iw-iw/zoom)*${cx}/1280':y='(ih-ih/zoom)*${cy}/720':d=${frames}:s=1280x720:fps=30[bg];` +
      (caption ? `[bg][1:v]overlay=0:0[out]` : `[bg]null[out]`),
    "-map",
    "[out]",
    "-t",
    String(dur),
    ...ENC,
    out,
  ]);
}
function segWebm(from, dur, out, { setptsDiv, caption, corner }) {
  const filters = [];
  let label = "[0:v]";
  filters.push(
    `${label}${setptsDiv ? `setpts=PTS/${setptsDiv},` : ""}fps=30,scale=1280:720[v0]`,
  );
  let cur = "v0";
  let idx = 1;
  for (const ov of [caption, corner].filter(Boolean)) {
    filters.push(`[${cur}][${idx}:v]overlay=0:0[v${idx}]`);
    cur = `v${idx}`;
    idx += 1;
  }
  const inputs = ["-ss", String(from), "-t", String(dur), "-i", path.join(ASSETS, "hero-raw.webm")];
  for (const ov of [caption, corner].filter(Boolean)) inputs.push("-i", ov);
  FF([...inputs, "-filter_complex", filters.join(";"), "-map", `[${cur}]`, ...ENC, out]);
}
function segFreeze(png, dur, out, { cx, cy, caption, corner }) {
  const frames = Math.round(dur * 30);
  const inputs = ["-loop", "1", "-framerate", "30", "-i", png];
  for (const ov of [caption, corner].filter(Boolean)) inputs.push("-i", ov);
  let chain = `[0:v]scale=1280:720,zoompan=z='min(zoom+0.0035,1.4)':x='(iw-iw/zoom)*${cx}/1280':y='(ih-ih/zoom)*${cy}/720':d=${frames}:s=1280x720:fps=30[v0]`;
  let cur = "v0";
  let idx = 1;
  for (const ov of [caption, corner].filter(Boolean)) {
    chain += `;[${cur}][${idx}:v]overlay=0:0[v${idx}]`;
    cur = `v${idx}`;
    idx += 1;
  }
  FF([...inputs, "-filter_complex", chain, "-map", `[${cur}]`, "-t", String(dur), ...ENC, out]);
}

function build() {
  const s = (n) => D(`slides/${n}.png`);
  const o = (n) => D(`seg/${n}.mp4`);
  const segs = [];
  const push = (name, fn) => {
    console.log(`segment ${name}`);
    fn(o(name));
    segs.push(o(name));
  };

  push("s1", (out) => segSlide(s("slide-01"), SCENES[0].dur, out));
  push("s2", (out) => segSlide(s("slide-02"), SCENES[1].dur, out));
  push("s3", (out) => segSlide(s("slide-03"), SCENES[2].dur, out));
  push("s4", (out) =>
    segKenBurns(s("feature-panel-src"), SCENES[3].dur, out, {
      zoomTo: 1.12,
      cx: 820,
      cy: 300,
      caption: s("cap-s4"),
    }),
  );
  push("s5", (out) =>
    segWebm(WEBM.start0, SCENES[4].dur, out, { caption: s("cap-s5"), corner: s("corner-mock") }),
  );
  // s6: ×6 middle + realtime approach to the breach
  const spedDur = (WEBM.speedTo - WEBM.speedFrom) / 6;
  push("s6a", (out) =>
    segWebm(WEBM.speedFrom, WEBM.speedTo - WEBM.speedFrom, out, {
      setptsDiv: 6,
      caption: s("cap-s6"),
      corner: s("corner-mock"),
    }),
  );
  push("s6b", (out) =>
    segWebm(WEBM.speedTo, WEBM.realtimeTo - WEBM.speedTo, out, {
      caption: s("cap-s6"),
      corner: s("corner-mock"),
    }),
  );
  push("s7a", (out) =>
    segFreeze(s("freeze-src"), SCENES[6].dur, out, { cx: 985, cy: 235, caption: s("cap-s7a"), corner: s("corner-mock") }),
  );
  push("s7b", (out) =>
    segWebm(WEBM.rollbackFrom, WEBM.rollbackTo - WEBM.rollbackFrom, out, {
      caption: s("cap-s7b"),
      corner: s("corner-mock"),
    }),
  );
  push("s7c", (out) =>
    segKenBurns(path.join(ASSETS, "flagsmith-unhealthy.png"), SCENES[8].dur, out, {
      zoomTo: 1.22,
      cx: 850,
      cy: 250,
      caption: s("cap-s7c"),
    }),
  );
  push("s8", (out) => segSlide(s("slide-08"), SCENES[9].dur, out));
  push("s9", (out) => segSlide(s("slide-09"), SCENES[10].dur, out));
  push("s10", (out) => segSlide(s("slide-10"), SCENES[11].dur, out));
  push("s11", (out) => segSlide(s("slide-11"), SCENES[12].dur, out));

  // concat + silent audio
  const list = D("seg/concat.txt");
  writeFileSync(list, segs.map((p) => `file '${p.replaceAll("\\", "/")}'`).join("\n"));
  const finalOut = D("reins-demo-silent.mp4");
  FF([
    "-f", "concat", "-safe", "0", "-i", list,
    "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo",
    "-c:v", "libx264", "-preset", "fast", "-crf", "19", "-pix_fmt", "yuv420p", "-r", "30",
    "-c:a", "aac", "-b:a", "96k", "-shortest", "-movflags", "+faststart",
    finalOut,
  ]);
  console.log(`wrote ${finalOut}`);

  // contact sheet: one mid-scene frame per scene, tiled 4×3
  const mids = [];
  let t = 0;
  const sceneLens = [10, 14, 16, 14, 16, spedDur + (WEBM.realtimeTo - WEBM.speedTo), 2, 4, 16, 17, 13, 13, 10];
  for (const d of sceneLens) {
    mids.push(t + d / 2);
    t += d;
  }
  const frames = [];
  mids.forEach((m, i) => {
    const f = D(`seg/mid-${String(i).padStart(2, "0")}.png`);
    FF(["-ss", m.toFixed(2), "-i", finalOut, "-frames:v", "1", "-vf", "scale=320:180", f]);
    frames.push(f);
  });
  FF([
    ...frames.flatMap((f) => ["-i", f]),
    "-filter_complex",
    `${frames.map((_, i) => `[${i}:v]`).join("")}concat=n=${frames.length}:v=1[a];` +
      `[a]tile=4x4:margin=6:padding=6:color=0x161920[out]`,
    "-map", "[out]", "-frames:v", "1", D("contact-sheet.png"),
  ]);
  console.log(`wrote ${D("contact-sheet.png")}`);

  const probe = execFileSync("ffprobe", [
    "-v", "error", "-show_entries", "format=duration,size",
    "-of", "default=noprint_wrappers=1", finalOut,
  ]).toString();
  console.log(probe);
  console.log(`scene midpoints: ${mids.map((m) => m.toFixed(2)).join(", ")}`);
  console.log(`total: ${t.toFixed(2)}s`);
}

// freeze frame source: the exact red-verdict moment in the webm (t=184 s).
FF(["-ss", "184", "-i", path.join(ASSETS, "hero-raw.webm"), "-frames:v", "1", s2f("freeze-src.png")]);
function s2f(n) {
  return D(`slides/${n}`);
}
copyFileSync(path.join(REPO, "scripts", "capture", "hero-video-tmp", "feature-panel.png"), s2f("feature-panel-src.png"));

await renderPngs();
build();

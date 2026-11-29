import "../design";
import "./landing.css";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Capsule, Emblem, InstrumentShell, MediaWindow, MonoLabel, Panel, PixelGlyph, Pill, ReinsLogo, ReinsMark, Seam } from "../design";
import { ANSWERS, LINKS, ROLLBACK_METRICS, type Metric } from "./content";

/* ------------------------------------------------------------------ helpers */

const DEMO_URL: string | undefined = import.meta.env.VITE_DEMO_VIDEO_URL || undefined;

function useReveal<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      el.dataset.shown = "true";
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            (e.target as HTMLElement).dataset.shown = "true";
            io.unobserve(e.target);
          }
        }
      },
      { threshold: 0.15 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return ref;
}

function Reveal({ children, className }: { children: ReactNode; className?: string }) {
  const ref = useReveal<HTMLDivElement>();
  return (
    <div ref={ref} className={`lp-reveal ${className ?? ""}`}>
      {children}
    </div>
  );
}

function Arrow({ dir = "right" }: { dir?: "right" | "left" | "down" | "up-right" }) {
  const rot = { right: 0, down: 90, left: 180, "up-right": -45 }[dir];
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden style={{ transform: `rotate(${rot}deg)` }}>
      <path d="M2 8h11M9 4l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function Mark({ size = 20, accent }: { size?: number; accent?: string }) {
  return <ReinsMark size={size} accent={accent} className="lp-mark" />;
}

/* ------------------------------------------------------------------ nav */

function Nav() {
  return (
    <header className="lp-nav-wrap">
      <nav className="lp-nav" aria-label="Main">
        <a className="lp-nav__brand r-focus" href="#/" aria-label="Reins home">
          <ReinsLogo height={20} />
        </a>
        <ul className="lp-nav__links">
          <li>
            <a className="r-focus" href="#how">How it works</a>
          </li>
          <li>
            <a className="r-focus" href="#proof">Proof</a>
          </li>
          <li>
            <a className="r-focus" href="#self-host">Self-host</a>
          </li>
          <li>
            <a className="r-focus" href="#skill">Skill</a>
          </li>
          <li>
            <a className="r-focus" href={LINKS.github}>GitHub</a>
          </li>
        </ul>
        <Capsule variant="coral" href={LINKS.console}>
          Open live console
        </Capsule>
      </nav>
    </header>
  );
}

/* ------------------------------------------------------------------ opening */

function Orbit({ variant }: { variant: "hero" | "horizon" }) {
  return (
    <div className={`lp-orbit lp-orbit--${variant}`} aria-hidden>
      <div className="lp-orbit__teal" />
      <div className="lp-orbit__glow" />
      <div className="lp-orbit__rim" />
      <div className="lp-orbit__ring lp-orbit__ring--1" />
      <div className="lp-orbit__ring lp-orbit__ring--2" />
      <div className="lp-orbit__disc" />
      <i className="lp-spark" style={{ left: "12%", top: "22%" }} />
      <i className="lp-spark" style={{ left: "86%", top: "30%", animationDelay: "1.1s" }} />
      <i className="lp-spark" style={{ left: "78%", top: "84%", animationDelay: "2.2s" }} />
      <div className="lp-orbit__scan" />
    </div>
  );
}

function Schematic() {
  const c = ANSWERS.control;
  const k = ANSWERS.candidate;
  return (
    <figure className="lp-schem" aria-labelledby="schem-cap">
      <figcaption id="schem-cap" className="lp-schem__cap r-caption">
        One question, two versions of a support bot. Real answers from our run.
      </figcaption>

      <div className="lp-doc">
        <div className="lp-doc__head">
          <MonoLabel size="micro">user question</MonoLabel>
          <MonoLabel size="micro">flag ai_live_demo</MonoLabel>
        </div>
        <p className="lp-doc__q">“{ANSWERS.question}”</p>
        <table className="lp-doc__table">
          <tbody>
            <tr>
              <th scope="row">control</th>
              <td>{c.model}</td>
              <td className="r-num">80%</td>
            </tr>
            <tr>
              <th scope="row">candidate</th>
              <td>{k.model}</td>
              <td className="r-num">20%</td>
            </tr>
          </tbody>
        </table>
      </div>

      <svg className="lp-fork" viewBox="0 0 400 60" preserveAspectRatio="none" aria-hidden>
        <path d="M200 0 V22 Q200 30 192 30 H108 Q100 30 100 38 V60" />
        <path d="M200 22 Q200 30 208 30 H292 Q300 30 300 38 V60" />
        <circle cx="200" cy="4" r="3" />
      </svg>

      <div className="lp-schem__outs">
        <MediaWindow tone="black" title="control" meta={<span className="lp-judge lp-judge--good">judge {c.judge}</span>}>
          <p className="lp-out__model">
            {c.model} <span>{c.prompt}</span>
          </p>
          <p className="lp-bubble">{c.text}</p>
        </MediaWindow>
        <MediaWindow tone="black" title="candidate · 20%" meta={<span className="lp-judge lp-judge--bad">judge {k.judge}</span>}>
          <p className="lp-out__model">
            {k.model} <span>{k.prompt}</span>
          </p>
          <p className="lp-bubble">
            {k.before}
            <mark className="lp-invented" title="Invented price">
              {k.invented}
            </mark>
            {k.after}
          </p>
        </MediaWindow>
      </div>

      <div className="lp-schem__verdict">
        <span className="lp-verdict-dot" aria-hidden />
        <span>
          <b>guard</b> quality 0.14 vs 1.00 → candidate to 0%, ~1 s after the breach
        </span>
      </div>
    </figure>
  );
}

function Opening() {
  return (
    <section className="lp-open" aria-labelledby="hero-title">
      <div className="lp-open__grid">
        <div className="lp-open__left">
          <Orbit variant="hero" />
          <div className="lp-lockup">
            <h1 id="hero-title" className="lp-hero-title">
              <span>Let a bad prompt</span> <span>roll itself back.</span>
            </h1>
            <p className="lp-hero-support">
              Reins puts your agent's prompt, model and params behind one self-hosted Flagsmith flag, scores every answer,
              and pulls a worse version back on its own.
            </p>
            <div className="lp-hero-actions">
              <Capsule
                variant="graphite"
                href={LINKS.console}
                icons={[<PixelGlyph key="f" name="flag" size={14} />]}
              >
                Open the live console
              </Capsule>
              {DEMO_URL ? (
                <Capsule variant="ghost" href={DEMO_URL} target="_blank" rel="noopener noreferrer">
                  <svg width="10" height="12" viewBox="0 0 10 12" aria-hidden>
                    <path d="M0 0l10 6-10 6z" fill="currentColor" />
                  </svg>
                  Watch the demo
                </Capsule>
              ) : (
                <Capsule variant="ghost" href={LINKS.docs}>
                  Read the README
                </Capsule>
              )}
            </div>
          </div>
        </div>
        <div className="lp-open__right">
          <Schematic />
        </div>
      </div>
      <div className="lp-open__strip r-caption">
        <span>Built on</span>
        <b>Flagsmith 2.295.2, self-hosted</b>
        <span aria-hidden>·</span>
        <span>TypeScript SDK</span>
        <span aria-hidden>·</span>
        <span>444 tests in CI</span>
        <span aria-hidden>·</span>
        <span>Optional Langfuse</span>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ proof */

function MetricChart({ m }: { m: Metric }) {
  const H = 108;
  const bar = (side: "control" | "candidate") => {
    const d = m[side];
    const lead = m.better === side;
    return (
      <div className={`lp-mbar ${lead ? "lp-mbar--lead" : ""}`}>
        <span className={`lp-mbar__value r-num ${lead ? "lp-mbar__value--lead" : ""}`}>{d.value}</span>
        <span className="lp-mbar__bar" style={{ height: Math.max(3, Math.round(d.ratio * H)) }} />
        <span className="lp-mbar__label r-axis">{m.labels ? m.labels[side === "control" ? 0 : 1] : side}</span>
      </div>
    );
  };
  return (
    <div className={`lp-metric ${m.name === "Quality" ? "lp-metric--key" : ""}`}>
      <div className="lp-metric__head">
        <span className="r-body-sm">{m.name}</span>
        <span className="r-axis">{m.direction}</span>
      </div>
      <div className="lp-metric__plot" style={{ height: H + 56 }}>
        <div className="lp-metric__grid" aria-hidden>
          <i />
          <i />
          <i />
        </div>
        {bar("control")}
        {bar("candidate")}
      </div>
      <p className="lp-metric__note r-caption">{m.note}</p>
    </div>
  );
}

function ProofRollback() {
  return (
    <div className="lp-proof__grid">
      <InstrumentShell
        tray={
          <p className="lp-tray r-body-sm">
            <Pill tone="coral">breach</Pill>
            <span>
              Quality fell more than 0.10 below control. Reins set the candidate's weight to 0% through the Flagsmith Admin
              API ~1 s later and posted <code>unhealthy</code> to Feature Health.
            </span>
          </p>
        }
      >
        <div className="lp-chart__head">
          <div>
            <p className="r-group-title">Candidate at a 20% canary</p>
            <p className="r-caption">control claude-sonnet-5-5 · candidate claude-haiku-4-5 · coral marks the better side</p>
          </div>
        </div>
        <div className="lp-metrics">
          {ROLLBACK_METRICS.map((m) => (
            <MetricChart key={m.name} m={m} />
          ))}
        </div>
      </InstrumentShell>
      <Methods
        rows={[
          ["Question set", "support bot, simulated users"],
          ["Control", "claude-sonnet-5-5, grounded prompt"],
          ["Candidate", "claude-haiku-4-5, answers from memory"],
          ["Exposure", "20% canary"],
          ["Scored runs", "99 control · 48 candidate"],
          ["Judge", "gpt-5-4-mini, temperature 0"],
          ["Flagsmith", "self-hosted 2.295.2"],
          ["Date", "Nov 2026"],
        ]}
      />
    </div>
  );
}

function ProofExperiment() {
  return (
    <div className="lp-proof__grid">
      <InstrumentShell
        tray={
          <p className="lp-tray r-body-sm">
            <Pill tone="good">Flagsmith result</Pill>
            <span>
              Flagsmith recommended “Consider rolling out concise.” We completed the experiment at control so the demo
              baseline stays stable; in production, finalize would make concise the new control.
            </span>
          </p>
        }
      >
        <div className="lp-chart__head">
          <div>
            <p className="r-group-title">Concise prompt vs control, 50 / 50</p>
            <p className="r-caption">same model on both arms; the prompt is the only change · coral marks the better side</p>
          </div>
        </div>
        <div className="lp-metrics lp-metrics--3">
          <MetricChart
            m={{
              name: "Quality",
              direction: "higher is better",
              control: { value: "1.000", ratio: 1 },
              candidate: { value: "0.999", ratio: 0.999 },
              better: "tie",
              note: "difference within noise",
              labels: ["control", "concise"],
            }}
          />
          <MetricChart
            m={{
              name: "Cost per answer",
              direction: "lower is better",
              control: { value: "100%", ratio: 1 },
              candidate: { value: "−40%", ratio: 0.6 },
              better: "candidate",
              note: "concise vs control, per answer",
              labels: ["control", "concise"],
            }}
          />
          <div className="lp-metric lp-metric--count">
            <div className="lp-metric__head">
              <span className="r-body-sm">Users enrolled</span>
              <span className="r-axis">by Flagsmith</span>
            </div>
            <p className="lp-count r-num">300</p>
            <p className="r-caption">155 control · 146 concise exposures</p>
          </div>
        </div>
      </InstrumentShell>
      <Methods
        rows={[
          ["Hypothesis", "concise prompt cuts cost, quality holds"],
          ["Arms", "control · concise (support_bot@3)"],
          ["Primary metric", "ai_support_bot__quality"],
          ["Judge", "gpt-5-4-mini, temperature 0"],
          ["Traffic", "300 simulated users"],
          ["Decision", "Flagsmith recommended concise; left at control for the demo"],
          ["Date", "Nov 2026"],
        ]}
      />
    </div>
  );
}

function Methods({ rows }: { rows: Array<[string, string]> }) {
  return (
    <Panel solid as="aside" className="lp-methods" markHost="var(--r-chapter)" aria-label="How we measured">
      <MonoLabel size="micro" tone="coral">
        How we measured
      </MonoLabel>
      <dl>
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt className="r-caption">{k}</dt>
            <dd className="r-body-sm">{v}</dd>
          </div>
        ))}
      </dl>
      <p className="r-caption">Real model calls, simulated users. Every figure is from one recorded run.</p>
    </Panel>
  );
}

function Proof() {
  const [tab, setTab] = useState<"rollback" | "experiment">("rollback");
  return (
    <section id="proof" className="lp-chapter lp-proof" aria-labelledby="proof-title">
      <Reveal className="lp-center">
        <Emblem glyph="gauge" />
        <h2 id="proof-title" className="r-section">
          Cheaper, faster, and wrong.
        </h2>
        <p className="lp-lead">
          The candidate was 10× cheaper per answer and quicker. It also invented a price. Reins measured all four and pulled it
          back.
        </p>
        <div className="r-tabs lp-tabs" role="tablist" aria-label="Proof">
          <button
            role="tab"
            id="tab-rollback"
            aria-controls="panel-proof"
            aria-selected={tab === "rollback"}
            className="r-tab"
            onClick={() => setTab("rollback")}
          >
            Automatic rollback
          </button>
          <button
            role="tab"
            id="tab-experiment"
            aria-controls="panel-proof"
            aria-selected={tab === "experiment"}
            className="r-tab"
            onClick={() => setTab("experiment")}
          >
            Experiment
          </button>
        </div>
      </Reveal>
      <div id="panel-proof" role="tabpanel" aria-labelledby={`tab-${tab}`} className="lp-proof__panel">
        {tab === "rollback" ? <ProofRollback /> : <ProofExperiment />}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ split: Flagsmith vs Reins */

const SPLIT: Array<{ fs: string; fsNote: string; api: string; reins: string; reinsNote: string }> = [
  {
    fs: "Flags + traffic split",
    fsNote: "Stores the AI config flag; assigns each user a variant.",
    api: "flag evaluation · identity",
    reins: "AI config convention + SDK",
    reinsNote: "One flag = prompt version + model + params. reins.get() reads it.",
  },
  {
    fs: "Multivariate weights",
    fsNote: "0% → 20% → 50% → 100%.",
    api: "Admin API · PUT featurestates",
    reins: "Guard, rollback, approvals",
    reinsNote: "Guard drops a breaching variant to 0%. Every step up needs a named human.",
  },
  {
    fs: "Feature Health",
    fsNote: "Shows the incident on the feature's Health tab.",
    api: "Feature Health webhook · unhealthy",
    reins: "Incident record",
    reinsNote: "Posts the numbers that breached, then healthy when a human resolves it.",
  },
  {
    fs: "Experiments",
    fsNote: "Bayesian engine picks the winner.",
    api: "events · ai_<name>__quality, __cost_usd …",
    reins: "Measurement",
    reinsNote: "Quality, cost, latency and errors for every answer.",
  },
  {
    fs: "Kill switch",
    fsNote: "Disable the flag.",
    api: "flag disabled",
    reins: "Safe defaults",
    reinsNote: "SDK falls back to the defaults in your code. Nothing throws.",
  },
];

function Split() {
  return (
    <section id="how" className="lp-chapter lp-split" aria-labelledby="split-title">
      <Reveal className="lp-chapter__lead">
        <div className="lp-chip-label">
          <Emblem glyph="flag" size="sm" />
          <MonoLabel tone="secondary">What we built, and what we didn't</MonoLabel>
        </div>
        <h2 id="split-title" className="r-chapter">
          Flagsmith is the dimmer.
          <br />
          <span className="lp-dim">Reins is the smoke detector wired to it.</span>
        </h2>
        <p className="lp-lead lp-lead--left">
          Flagsmith already switches and splits traffic. It doesn't know if an answer was right. Reins measures each answer and
          drives Flagsmith through its own APIs.
        </p>
      </Reveal>

      <div className="lp-split__table" role="table" aria-label="Flagsmith does, Reins adds">
        <div className="lp-split__row lp-split__row--head" role="row">
          <div role="columnheader" className="lp-split__colhead">
            <MonoLabel tone="text">Flagsmith does</MonoLabel>
            <span className="r-caption">official image, self-hosted · we didn't build it</span>
          </div>
          <div role="columnheader" className="lp-split__colhead lp-split__colhead--api">
            <MonoLabel>API Reins calls</MonoLabel>
          </div>
          <div role="columnheader" className="lp-split__colhead">
            <MonoLabel tone="coral">Reins adds</MonoLabel>
            <span className="r-caption">open source, this repo</span>
          </div>
        </div>
        {SPLIT.map((r) => (
          <div className="lp-split__row" role="row" key={r.fs}>
            <Panel as="div" role="cell" className="lp-split__cell" markHost="var(--r-chapter)">
              <p className="r-tile-title">{r.fs}</p>
              <p className="r-caption">{r.fsNote}</p>
            </Panel>
            <div role="cell" className="lp-split__api">
              <span className="lp-split__line" aria-hidden>
                <Arrow dir="left" />
              </span>
              <code>{r.api}</code>
            </div>
            <Panel as="div" role="cell" className="lp-split__cell lp-split__cell--reins" markHost="var(--r-chapter)">
              <p className="r-tile-title">{r.reins}</p>
              <p className="r-caption">{r.reinsNote}</p>
            </Panel>
          </div>
        ))}
      </div>
      <div className="lp-split__only">
        <MonoLabel>Reins only, no Flagsmith call</MonoLabel>
        <ul>
          <li>Console</li>
          <li>Collector</li>
          <li>One-command self-host</li>
          <li>Langfuse prompt + trace link</li>
          <li>Agent Skill</li>
        </ul>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ rollout sequence */

const STEPS = [
  { n: "01", glyph: "terminal" as const, title: "New prompt version in git", body: "prompts/support_bot/2.md. The text stays in git or Langfuse, never in the flag.", exp: "—" },
  { n: "02", glyph: "flag" as const, title: "Flag variant at 0%", body: "The flag gains a candidate: prompt support_bot@2, model, params.", exp: "0%" },
  { n: "03", glyph: "hand" as const, title: "A human starts the canary", body: "Named approver in the console. Flagsmith weights move to 20%.", exp: "20%" },
  { n: "04", glyph: "eye" as const, title: "Guard compares every 30 s", body: "Candidate vs control over the last 10 min, after 30 runs each.", exp: "20%" },
];

function Rollout() {
  return (
    <section className="lp-chapter lp-rollout" aria-labelledby="rollout-title">
      <Reveal className="lp-chapter__lead">
        <div className="lp-chip-label">
          <Emblem glyph="shield" size="sm" />
          <MonoLabel tone="secondary">How a rollout goes</MonoLabel>
        </div>
        <h2 id="rollout-title" className="r-chapter">
          Safer on its own.
          <br />
          <span className="lp-dim">Riskier only with a name on it.</span>
        </h2>
      </Reveal>
      <ol className="lp-steps">
        {STEPS.map((s) => (
          <li key={s.n}>
            <Panel as="div" className="lp-step" markHost="var(--r-recess)">
              <div className="lp-step__top">
                <span className="r-axis">{s.n}</span>
                <span className="lp-step__exp r-num">{s.exp}</span>
              </div>
              <Emblem glyph={s.glyph} size="sm" />
              <p className="r-tile-title">{s.title}</p>
              <p className="r-caption">{s.body}</p>
            </Panel>
          </li>
        ))}
        <li className="lp-steps__fork">
          <Panel as="div" className="lp-step lp-step--bad" markHost="var(--r-recess)">
            <div className="lp-step__top">
              <span className="r-axis">05a · breach</span>
              <span className="lp-step__exp r-num">20% → 0%</span>
            </div>
            <p className="r-tile-title">Automatic rollback</p>
            <p className="r-caption">No human needed to make it safer. Feature Health shows unhealthy.</p>
          </Panel>
          <Panel as="div" className="lp-step lp-step--good" markHost="var(--r-recess)">
            <div className="lp-step__top">
              <span className="r-axis">05b · healthy</span>
              <span className="lp-step__exp r-num">50% → 100%</span>
            </div>
            <p className="r-tile-title">A human approves each step</p>
            <p className="r-caption">Finalize makes the candidate the new control.</p>
          </Panel>
        </li>
      </ol>
    </section>
  );
}

/* ------------------------------------------------------------------ product view */

function Product() {
  return (
    <section className="lp-chapter lp-product" aria-labelledby="product-title">
      <Reveal className="lp-center">
        <Emblem glyph="eye" />
        <h2 id="product-title" className="r-section">
          One screen per rollout.
        </h2>
        <p className="lp-lead">Live numbers, the guard's verdict, who approved what, and a link to the incident in Flagsmith.</p>
      </Reveal>
      <div className="lp-product__stage">
        <div className="lp-notes lp-notes--left" aria-hidden>
          <p className="lp-note r-hand">guard verdict, refreshed every 30 s</p>
          <p className="lp-note r-hand">each step up names a human</p>
        </div>
        <MediaWindow title="reins-control.fly.dev / console" meta="read-only demo" bodyClassName="lp-product__body">
          <img
            src={`${import.meta.env.BASE_URL}shots/console.png`}
            alt="Reins console showing a rollout: control and candidate metrics, the guard verdict and the approval trail"
            width={1600}
            height={1000}
          />
        </MediaWindow>
        <div className="lp-notes lp-notes--right" aria-hidden>
          <p className="lp-note r-hand">rolled back ~1 s after the breach</p>
          <p className="lp-note r-hand">opens Flagsmith Feature Health</p>
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ self-host + SDK */

const CODE_DEPLOY = (
  <>
    <span className="c"># Flagsmith + Postgres + Reins control + console on your Fly org</span>
    {"\n"}
    <span className="k">node</span> scripts/deploy-fly.mjs --prefix acme --yes
    {"\n\n"}
    <span className="c"># add self-hosted Langfuse</span>
    {"\n"}
    <span className="k">node</span> scripts/deploy-fly.mjs --prefix acme --with-langfuse --yes
    {"\n\n"}
    <span className="c"># tear it all down</span>
    {"\n"}
    <span className="k">node</span> scripts/deploy-fly.mjs --destroy --prefix acme
  </>
);

const CODE_SDK = (
  <>
    <span className="k">import</span> {"{ createReins, gitPrompts }"} <span className="k">from</span> <span className="s">"reins"</span>;{"\n\n"}
    <span className="k">const</span> reins = createReins({"{"}
    {"\n"}  flagsmith: {"{"} environmentKey, apiUrl {"}"},{"\n"}  prompts: gitPrompts({"{"} dir: <span className="s">"./prompts"</span> {"}"}),{"\n"}  defaults: {"{"} support_bot: {"{"} model: <span className="s">"anthropic/claude-haiku-4-5"</span>, prompt: <span className="s">"support_bot@1"</span> {"} }"},{"\n"}  collector: {"{"} url, apiKey {"}"},{"\n"}
    {"});"}
    {"\n\n"}
    <span className="k">const</span> cfg = <span className="k">await</span> reins.get(<span className="s">"support_bot"</span>, {"{"} identity: user.id {"}"});{"\n"}
    <span className="k">const</span> run = cfg.startRun();{"\n"}
    <span className="k">const</span> answer = <span className="k">await</span> callYourLLM(cfg.model, cfg.prompt.render({"{"} question {"}"}), cfg.params);{"\n"}
    <span className="k">await</span> run.end({"{"} inputTokens, outputTokens, costUsd, score: <span className="k">await</span> judge(answer) {"}"});
  </>
);

function SelfHost() {
  const [tab, setTab] = useState<"deploy" | "sdk">("deploy");
  return (
    <section id="self-host" className="lp-band lp-setup" aria-labelledby="setup-title">
      <div className="lp-setup__grid">
        <Reveal className="lp-setup__text">
          <div className="lp-chip-label">
            <Emblem glyph="box" size="sm" />
            <MonoLabel tone="secondary">Self-host</MonoLabel>
          </div>
          <h2 id="setup-title" className="r-section">
            Your stack, one command.
          </h2>
          <p className="r-reading lp-muted">
            Deploys the official Flagsmith image with Postgres and Feature Health, the Reins control service and console, and
            optionally Langfuse. Idempotent; re-run it to resume.
          </p>
          <p className="r-reading lp-muted">
            In your agent, eight lines: read the config, start a run, end it with tokens, cost and a score. If Flagsmith is
            down, you get your code defaults.
          </p>
          <div id="skill" className="lp-skill">
            <Panel solid markHost="var(--r-recess)">
              <div className="lp-chip-label">
                <Emblem glyph="spark" size="sm" />
                <MonoLabel tone="coral">Agent Skill</MonoLabel>
              </div>
              <p className="r-tile-title">migrate-ai-config-to-flagsmith</p>
              <p className="r-caption">
                Finds hard-coded prompts, models and params in a repo and moves them into Flagsmith flags with the official
                CLI. Dev environment first; it asks before touching production.
              </p>
              <a className="lp-link r-focus" href={LINKS.skill}>
                Read the skill <Arrow />
              </a>
            </Panel>
          </div>
        </Reveal>
        <MediaWindow
          className="lp-codewin"
          title={
            <span className="r-tabs r-tabs--sm" role="tablist" aria-label="Code">
              <button role="tab" aria-selected={tab === "deploy"} className="r-tab" onClick={() => setTab("deploy")}>
                one command
              </button>
              <button role="tab" aria-selected={tab === "sdk"} className="r-tab" onClick={() => setTab("sdk")}>
                your agent
              </button>
            </span>
          }
          meta={tab === "deploy" ? "PowerShell / bash" : "agent.ts"}
        >
          <pre className="r-code" role="tabpanel">
            <code>{tab === "deploy" ? CODE_DEPLOY : CODE_SDK}</code>
          </pre>
        </MediaWindow>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ FAQ */

const FAQ: Array<[string, ReactNode]> = [
  [
    "Doesn't Flagsmith already do this?",
    "Flagsmith switches flags, splits traffic and runs experiments. It doesn't score answers, and nothing in it turns a variant down when quality drops. Reins adds the measurement, the guard and the approval trail, and uses Flagsmith's APIs to act.",
  ],
  [
    "What if Flagsmith or the judge is down?",
    "The SDK never throws: if Flagsmith, the collector or Langfuse is unreachable, get() returns the defaults in your code. Runs without a score are left out of the quality average, and the guard waits for 30 runs per variant before it judges.",
  ],
  [
    "Does Reins call my LLM?",
    "No. Your code calls the model and the judge. Reins tells you which prompt version, model and params to use, and records what you report back.",
  ],
  [
    "Can it roll a change forward on its own?",
    "No. Reins may make things safer without asking: roll back or pause. Starting a canary, every step up and finalizing all need a named human.",
  ],
  [
    "Are my prompts and answers sent anywhere?",
    "Prompt text stays in git or your own Langfuse; the flag only names a version. Answers aren't sent unless you set captureIO: true, and identities are stored as hashes.",
  ],
  [
    "How is answer quality measured?",
    "You pass a 0–1 score to run.end(). In our runs it came from a judge model from a different vendor than the answering model (gpt-5-4-mini, temperature 0, key-fact rubric).",
  ],
];

function Faq() {
  const [open, setOpen] = useState(0);
  return (
    <section className="lp-band lp-faq" aria-labelledby="faq-title">
      <div className="lp-faq__grid">
        <div className="lp-faq__left">
          <Emblem glyph="spark" size="sm" />
          <span className="r-micro lp-faq__kicker">Questions</span>
          <h2 id="faq-title" className="lp-faq__title">
            Fair questions.
          </h2>
        </div>
        <div className="lp-faq__list">
          {FAQ.map(([q, a], i) => {
            const isOpen = open === i;
            return (
              <div className="lp-q" key={q}>
                <h3>
                  <button
                    className="lp-q__trigger r-focus"
                    aria-expanded={isOpen}
                    aria-controls={`faq-${i}`}
                    id={`faq-q-${i}`}
                    onClick={() => setOpen(isOpen ? -1 : i)}
                  >
                    <span>{q}</span>
                    <span className={`lp-q__icon ${isOpen ? "is-open" : ""}`} aria-hidden />
                  </button>
                </h3>
                <div id={`faq-${i}`} role="region" aria-labelledby={`faq-q-${i}`} hidden={!isOpen} className="lp-q__answer r-answer">
                  {a}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ close + footer */

function Horizon() {
  return (
    <section className="lp-horizon" aria-labelledby="close-title">
      <div className="lp-horizon__text">
        <span className="r-micro lp-muted">Track 03 · Build on open-source Flagsmith</span>
        <h2 id="close-title" className="r-closing">
          Ship the prompt change.
          <br />
          Keep a hand on it.
        </h2>
        <Capsule variant="graphite" href={LINKS.console} icons={[<PixelGlyph key="f" name="flag" size={14} />]}>
          Open the live console
        </Capsule>
      </div>
      <Orbit variant="horizon" />
    </section>
  );
}

function Wordmark() {
  // Modular block lettering on a 5×5 cell grid, 1-cell gaps: R E I N S.
  return (
    <svg className="lp-word" viewBox="0 0 29 5" role="img" aria-label="Reins" preserveAspectRatio="xMidYMax meet">
      <path fillRule="evenodd" d="M0 0H4L5 1V2L4 3L5 4V5H4V4.4L2.6 3H1V5H0Z M1 1H4V2H1Z" />
      <path transform="translate(6 0)" d="M0.6 0H5V1H1V2H4V3H1V4H5V5H0V0.6Z" />
      <path transform="translate(12 0)" d="M0 0H5V1H3V4H5V5H0V4H2V1H0Z" />
      <path transform="translate(18 0)" d="M0 0H1.4L4 3.2V0H5V5H3.6L1 1.8V5H0Z" />
      <path transform="translate(24 0)" d="M1 0H5V1H1V2H4L5 3V4L4 5H0V4H4V3H1L0 2V1Z" />
    </svg>
  );
}

function Footer() {
  return (
    <footer className="lp-footer">
      <Seam from="var(--r-canvas)" to="var(--r-coral)" />
      <div className="lp-footer__field">
        <div className="lp-footer__top">
          <a className="lp-footer__brand r-focus" href="#/">
            <Mark size={24} accent="currentColor" /> Reins
          </a>
          <a className="lp-footer__tile r-focus" href={LINKS.upstreamBug}>
            <span className="r-micro">Upstream</span>
            <span className="r-body-sm">We filed Flagsmith#9154 while building this</span>
            <Arrow dir="up-right" />
          </a>
        </div>
        <div className="lp-footer__dir">
          <div>
            <p className="r-group-title">Project</p>
            <ul className="r-utility">
              <li>
                <a href={LINKS.github}>GitHub</a>
              </li>
              <li>
                <a href={LINKS.console}>Live console</a>
              </li>
              <li>
                <a href={LINKS.docs}>Docs</a>
              </li>
            </ul>
          </div>
          <div>
            <p className="r-group-title">Build</p>
            <ul className="r-utility">
              <li>
                <a href={LINKS.selfHostDocs}>Self-hosting</a>
              </li>
              <li>
                <a href={LINKS.skill}>Agent Skill</a>
              </li>
            </ul>
          </div>
          <div>
            <p className="r-group-title">Flagsmith</p>
            <ul className="r-utility">
              <li>
                <a href={LINKS.flagsmith}>Flagsmith on GitHub</a>
              </li>
              <li>
                <a href={LINKS.upstreamBug}>Flagsmith#9154</a>
              </li>
            </ul>
          </div>
          <div>
            <p className="r-group-title">Hackathon</p>
            <ul className="r-utility">
              <li>
                <a href={LINKS.hackathon}>Track 03 · TOGGLEWARS</a>
              </li>
            </ul>
          </div>
        </div>
        <Wordmark />
      </div>
    </footer>
  );
}

/* ------------------------------------------------------------------ page */

export default function Landing() {
  useEffect(() => {
    const prev = document.title;
    document.title = "Reins — runtime control for AI agents on Flagsmith";
    return () => {
      document.title = prev;
    };
  }, []);
  return (
    <div className="lp">
      <a className="lp-skip" href="#main">
        Skip to content
      </a>
      <Nav />
      <main id="main">
        <Opening />
        <Proof />
        <Split />
        <Rollout />
        <Product />
        <SelfHost />
        <Faq />
        <Horizon />
      </main>
      <Footer />
    </div>
  );
}

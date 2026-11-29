// Every number on the landing page lives here. Sources: README.md, docs/assets/live-examples.md, docs/experiment.md.

export const LINKS = {
  github: "https://github.com/sudhersankv/reins",
  console: "#/console?demo=1",
  demo: "#demo",
  docs: "https://github.com/sudhersankv/reins#readme",
  selfHostDocs: "https://github.com/sudhersankv/reins/blob/main/docs/self-hosting.md",
  skill: "https://github.com/sudhersankv/reins/tree/main/skills/migrate-ai-config-to-flagsmith",
  upstreamBug: "https://github.com/Flagsmith/flagsmith/issues/9154",
  flagsmith: "https://github.com/Flagsmith/flagsmith",
  hackathon: "https://www.wemakedevs.org/hackathons/flagsmith",
};

export const ANSWERS = {
  question: "How much does the Pro plan cost?",
  control: {
    model: "claude-sonnet-5-5",
    prompt: "support_bot@1 · grounded",
    text: "$24 per seat per month … or $240 per seat per year.",
    judge: "1.0",
  },
  candidate: {
    model: "claude-haiku-4-5",
    prompt: "support_bot@2 · from memory",
    before: "around ",
    invented: "$99 a month",
    after: ", though pricing can vary depending on your region and any current promos.",
    judge: "0.0",
  },
};

export type Metric = {
  name: string;
  direction: "higher is better" | "lower is better";
  control: { value: string; ratio: number };
  candidate: { value: string; ratio: number };
  /** Which side reads better on this metric. */
  better: "control" | "candidate" | "tie";
  note: string;
  /** Bar labels; defaults to "control" / "candidate". */
  labels?: [string, string];
};

export const ROLLBACK_METRICS: Metric[] = [
  {
    name: "Quality",
    direction: "higher is better",
    control: { value: "1.00", ratio: 1 },
    candidate: { value: "0.14", ratio: 0.14 },
    better: "control",
    note: "judge score, 99 vs 48 scored runs",
  },
  {
    name: "Cost per answer",
    direction: "lower is better",
    control: { value: "$0.0031", ratio: 1 },
    candidate: { value: "$0.00032", ratio: 0.103 },
    better: "candidate",
    note: "10× cheaper",
  },
  {
    name: "p95 latency",
    direction: "lower is better",
    control: { value: "2.04 s", ratio: 1 },
    candidate: { value: "1.37 s", ratio: 0.67 },
    better: "candidate",
    note: "faster",
  },
  {
    name: "Errors",
    direction: "lower is better",
    control: { value: "0.0%", ratio: 0 },
    candidate: { value: "0.0%", ratio: 0 },
    better: "tie",
    note: "no errors on either side",
  },
];

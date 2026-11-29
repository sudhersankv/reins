/**
 * Reins design primitives. Pair with tokens.css (loaded by `src/design/index.ts`).
 * Every component accepts `className` and passes extra HTML props through.
 */
import type { AnchorHTMLAttributes, ButtonHTMLAttributes, CSSProperties, HTMLAttributes, ReactNode } from "react";

function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

/**
 * Panel — square 1px frame with 2px corner registration marks.
 * Use for capability tiles, methods cards, diagram cells. Never round it.
 * `markHost` must match the background the panel sits on (marks cut a ring of that colour).
 */
export function Panel({
  children,
  className,
  flush,
  solid,
  markHost,
  as: Tag = "div",
  style,
  ...rest
}: HTMLAttributes<HTMLElement> & {
  flush?: boolean;
  solid?: boolean;
  markHost?: string;
  as?: "div" | "section" | "article" | "aside" | "li" | "figure";
}) {
  const s = markHost ? ({ ...style, "--r-mark-host": markHost } as CSSProperties) : style;
  return (
    <Tag className={cx("r-panel", flush && "r-panel--flush", solid && "r-panel--solid", className)} style={s} {...rest}>
      <span aria-hidden className="r-panel__mark r-panel__mark--tl" />
      <span aria-hidden className="r-panel__mark r-panel__mark--tr" />
      <span aria-hidden className="r-panel__mark r-panel__mark--bl" />
      <span aria-hidden className="r-panel__mark r-panel__mark--br" />
      {children}
    </Tag>
  );
}

/**
 * InstrumentShell — 20px outer shell, 4px lip, 16px insert. Holds a chart or reading.
 * `tray` renders a darker lower tray (results, captions) inside the same shell.
 */
export function InstrumentShell({
  children,
  tray,
  className,
  insertClassName,
  ...rest
}: HTMLAttributes<HTMLDivElement> & { tray?: ReactNode; insertClassName?: string }) {
  return (
    <div className={cx("r-shell", className)} {...rest}>
      <div className={cx("r-shell__insert", insertClassName)}>{children}</div>
      {tray !== undefined && <div className="r-shell__tray">{tray}</div>}
    </div>
  );
}

/**
 * MediaWindow — 12px window with a mono header (three dots, title, optional meta/tabs).
 * `tone="black"` for floating diagrams, default charcoal for dense live UI.
 */
export function MediaWindow({
  title,
  meta,
  dots = true,
  tone = "charcoal",
  bodyClassName,
  children,
  className,
  ...rest
}: Omit<HTMLAttributes<HTMLDivElement>, "title"> & {
  title?: ReactNode;
  meta?: ReactNode;
  dots?: boolean;
  tone?: "charcoal" | "black";
  bodyClassName?: string;
}) {
  return (
    <div className={cx("r-window", tone === "black" && "r-window--black", className)} {...rest}>
      {(title !== undefined || meta !== undefined || dots) && (
        <div className="r-window__head">
          {dots && (
            <span className="r-window__dots" aria-hidden>
              <i />
              <i />
              <i />
            </span>
          )}
          {title !== undefined && <span className="r-window__title">{title}</span>}
          {meta !== undefined && <span className="r-window__meta">{meta}</span>}
        </div>
      )}
      <div className={cx("r-window__body", bodyClassName)}>{children}</div>
    </div>
  );
}

export type ProofDatum = {
  /** Text shown above the bar, e.g. "0.14". */
  value: string;
  /** 0..1 — bar height as a fraction of `height`. */
  ratio: number;
  /** Label under the bar, e.g. "Candidate". */
  label: ReactNode;
  /** Optional second line under the label (model name, sample size). */
  sub?: ReactNode;
  /** The coral reading. Exactly one datum should lead. */
  lead?: boolean;
};

/**
 * ProofBar — value above bar, label below. One coral lead, pewter peers.
 * Keep the axis quiet; put conditions in a caption beside or below.
 */
export function ProofBar({ data, height = 180, className, ...rest }: HTMLAttributes<HTMLDivElement> & { data: ProofDatum[]; height?: number }) {
  return (
    <div className={cx("r-proof", className)} {...rest}>
      {data.map((d, i) => (
        <div key={i} className={cx("r-proof__col", d.lead && "r-proof__col--lead")}>
          <span className={cx("r-proof__value", d.lead ? "r-proof-number" : "r-peer-number")}>{d.value}</span>
          <span
            className="r-proof__bar"
            aria-hidden
            style={{ height: Math.max(4, Math.round(Math.min(1, Math.max(0, d.ratio)) * height)) }}
          />
          <span className="r-proof__label r-body-sm">{d.label}</span>
          {d.sub !== undefined && <span className="r-proof__sub r-axis">{d.sub}</span>}
        </div>
      ))}
    </div>
  );
}

/** MonoLabel — uppercase mono instrument label. `size="micro"` for 10px. `tone` picks the colour. */
export function MonoLabel({
  children,
  size = "label",
  tone = "muted",
  className,
  style,
  ...rest
}: HTMLAttributes<HTMLSpanElement> & { size?: "label" | "micro"; tone?: "muted" | "text" | "coral" | "secondary" }) {
  const color = { muted: "var(--r-muted)", text: "var(--r-text)", coral: "var(--r-coral)", secondary: "var(--r-secondary)" }[tone];
  return (
    <span className={cx(size === "micro" ? "r-micro" : "r-label", className)} style={{ color, ...style }} {...rest}>
      {children}
    </span>
  );
}

type CapsuleVariant = "coral" | "graphite" | "ghost";
type CapsuleCommon = { variant?: CapsuleVariant; size?: "md" | "sm"; icons?: ReactNode[]; plain?: boolean };

function capsuleClass(variant: CapsuleVariant, size: "md" | "sm", plain: boolean | undefined, className?: string) {
  return cx("r-btn", `r-btn--${variant}`, size === "sm" && variant !== "coral" && "r-btn--sm", plain && "r-btn--plain", className);
}

function CapsuleInner({ icons, children }: { icons?: ReactNode[]; children: ReactNode }) {
  return (
    <>
      {icons && icons.length > 0 && (
        <span className="r-btn__discs" aria-hidden>
          {icons.map((ic, i) => (
            <span key={i}>{ic}</span>
          ))}
        </span>
      )}
      {children}
    </>
  );
}

/**
 * Capsule — pill action.
 *  - `coral`: the one conversion action per view (nav CTA). 28px, mono.
 *  - `graphite`: main action inside dark scenes; optional overlapping white `icons` discs. 44px.
 *  - `ghost`: secondary action beside graphite.
 * Renders <a> when `href` is given, else <button>.
 */
export type CapsuleProps = CapsuleCommon &
  (
    | (AnchorHTMLAttributes<HTMLAnchorElement> & { href: string })
    | (ButtonHTMLAttributes<HTMLButtonElement> & { href?: undefined })
  );

export function Capsule(props: CapsuleProps) {
  const { variant = "graphite", size = "md", icons, plain, className, children, ...rest } = props;
  const cls = capsuleClass(variant, size, plain ?? (variant === "graphite" && !icons), className);
  if (typeof rest.href === "string") {
    return (
      <a className={cls} {...(rest as AnchorHTMLAttributes<HTMLAnchorElement>)}>
        <CapsuleInner icons={icons}>{children}</CapsuleInner>
      </a>
    );
  }
  return (
    <button type="button" className={cls} {...(rest as ButtonHTMLAttributes<HTMLButtonElement>)}>
      <CapsuleInner icons={icons}>{children}</CapsuleInner>
    </button>
  );
}

/** Pill — small status/tag chip (not clickable). Tones: neutral, coral (bad/selected), good, warn. */
export function Pill({
  tone = "neutral",
  dot = true,
  className,
  children,
  ...rest
}: HTMLAttributes<HTMLSpanElement> & { tone?: "neutral" | "coral" | "good" | "warn"; dot?: boolean }) {
  return (
    <span className={cx("r-pill", tone !== "neutral" && `r-pill--${tone}`, !dot && "r-pill--plain", className)} {...rest}>
      {children}
    </span>
  );
}

/** Pixel glyphs drawn on an 8×8 grid. Add more by listing filled cells as "x,y". */
const GLYPHS: Record<string, string[]> = {
  flag: ["1,0", "1,1", "1,2", "1,3", "1,4", "1,5", "1,6", "1,7", "2,1", "3,1", "4,1", "5,1", "6,2", "2,2", "3,2", "4,2", "5,2", "2,3", "3,3", "4,3", "5,3", "6,3"],
  gauge: ["2,1", "3,1", "4,1", "5,1", "1,2", "6,2", "0,3", "7,3", "0,4", "4,4", "7,4", "3,5", "0,5", "7,5", "0,6", "7,6", "3,4", "4,3", "5,2"],
  shield: ["1,1", "2,1", "3,1", "4,1", "5,1", "6,1", "1,2", "6,2", "1,3", "6,3", "1,4", "6,4", "2,5", "5,5", "3,6", "4,6", "3,3", "4,3", "3,4", "4,4"],
  hand: ["2,0", "2,1", "2,2", "2,3", "3,1", "3,2", "3,3", "4,1", "4,2", "4,3", "5,2", "5,3", "1,3", "1,4", "2,4", "3,4", "4,4", "5,4", "2,5", "3,5", "4,5", "5,5", "3,6", "4,6"],
  flask: ["3,0", "4,0", "3,1", "4,1", "3,2", "4,2", "2,3", "5,3", "1,4", "6,4", "1,5", "2,5", "3,5", "4,5", "5,5", "6,5", "0,6", "7,6", "0,7", "1,7", "2,7", "3,7", "4,7", "5,7", "6,7", "7,7"],
  box: ["1,1", "2,1", "3,1", "4,1", "5,1", "6,1", "1,2", "6,2", "1,3", "3,3", "4,3", "6,3", "1,4", "6,4", "1,5", "6,5", "1,6", "2,6", "3,6", "4,6", "5,6", "6,6"],
  spark: ["3,0", "3,1", "3,2", "0,3", "1,3", "2,3", "4,3", "5,3", "6,3", "3,4", "3,5", "3,6", "3,3"],
  terminal: ["0,1", "1,1", "2,1", "3,1", "4,1", "5,1", "6,1", "7,1", "0,2", "7,2", "0,3", "2,3", "7,3", "0,4", "3,4", "7,4", "0,5", "2,5", "4,5", "5,5", "7,5", "0,6", "1,6", "2,6", "3,6", "4,6", "5,6", "6,6", "7,6"],
  eye: ["2,2", "3,2", "4,2", "5,2", "1,3", "6,3", "0,4", "3,4", "4,4", "7,4", "1,5", "6,5", "2,6", "3,6", "4,6", "5,6", "3,3", "4,3"],
};
export type EmblemGlyph = keyof typeof GLYPHS;

/** PixelGlyph — bare 8×8 pixel icon (currentColor). */
export function PixelGlyph({ name, size = 16 }: { name: EmblemGlyph; size?: number }) {
  return (
    <svg viewBox="0 0 8 8" width={size} height={size} aria-hidden shapeRendering="crispEdges">
      {GLYPHS[name]!.map((c) => {
        const [x, y] = c.split(",").map(Number);
        return <rect key={c} x={x} y={y} width="1" height="1" fill="currentColor" />;
      })}
    </svg>
  );
}

/** Emblem — pixel glyph in a lit, double-bezeled disc. Attach to capability names and diagrams only. */
export function Emblem({
  glyph,
  size = "md",
  tint,
  label,
  className,
}: {
  glyph: EmblemGlyph;
  size?: "sm" | "md" | "lg";
  tint?: string;
  label?: string;
  className?: string;
}) {
  const style = tint ? ({ "--r-emblem-tint": tint } as CSSProperties) : undefined;
  return (
    <span
      className={cx("r-emblem", size !== "md" && `r-emblem--${size}`, className)}
      style={style}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <PixelGlyph name={glyph} />
    </span>
  );
}

/** Seam — 40px stippled dither between two fields (default eclipse black → coral). */
export function Seam({ from, to, className }: { from?: string; to?: string; className?: string }) {
  const style = { "--r-seam-from": from, "--r-seam-to": to } as CSSProperties;
  return (
    <div className={cx("r-seam", className)} style={style} aria-hidden>
      <i />
      <i />
      <i />
      <i />
    </div>
  );
}

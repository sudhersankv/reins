/** Shared CLI argument helpers for chat/simulate (fail loudly, exit 2 on bad input). */
import { VARIANTS, type VariantName } from "./variants.js";

export function parseForceVariant(value: string | undefined): VariantName | undefined {
  if (value === undefined) return undefined;
  if ((VARIANTS as readonly string[]).includes(value)) return value as VariantName;
  console.error(`invalid --force-variant "${value}": expected one of ${VARIANTS.join(", ")}`);
  process.exit(2);
}

/** Parse a numeric CLI arg; on NaN or below `min`, print a clear error and exit 2. */
export function parseNumericArg(name: string, raw: string, min?: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || (min !== undefined && n < min)) {
    console.error(
      `invalid --${name} "${raw}": expected a number${min !== undefined ? ` >= ${min}` : ""}`,
    );
    process.exit(2);
  }
  return n;
}

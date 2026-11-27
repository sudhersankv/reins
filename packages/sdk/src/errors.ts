/**
 * Error thrown for programmer errors only: unknown config key, missing default prompt file,
 * malformed prompt refs, invalid feedback names. Remote service failures never produce this.
 */
export class ReinsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReinsError";
  }
}

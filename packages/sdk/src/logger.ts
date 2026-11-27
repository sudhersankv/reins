import type { Logger } from "./types.js";

/**
 * Default logger when none is configured: info/warn/error go to the console, debug output is
 * dropped unless `REINS_DEBUG=1`, so high-volume diagnostics never flood an app's logs.
 */
export function defaultLogger(): Logger {
  const debugEnabled = typeof process !== "undefined" && process.env?.["REINS_DEBUG"] === "1";
  return {
    debug: debugEnabled ? (message, ...args) => console.debug(message, ...args) : () => {},
    info: (message, ...args) => console.info(message, ...args),
    warn: (message, ...args) => console.warn(message, ...args),
    error: (message, ...args) => console.error(message, ...args),
  };
}

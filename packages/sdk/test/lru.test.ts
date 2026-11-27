import { describe, expect, it } from "vitest";
import { LruCache, TtlLruCache } from "../src/index.js";

describe("LruCache", () => {
  it("evicts the least recently used entry past maxSize", () => {
    const cache = new LruCache<string, number>(2);
    cache.set("a", 1);
    cache.set("b", 2);
    cache.set("c", 3);
    expect(cache.has("a")).toBe(false);
    expect(cache.get("b")).toBe(2);
    expect(cache.get("c")).toBe(3);
  });

  it("a read refreshes recency", () => {
    const cache = new LruCache<string, number>(2);
    cache.set("a", 1);
    cache.set("b", 2);
    expect(cache.get("a")).toBe(1); // a is now most recent
    cache.set("c", 3);
    expect(cache.has("b")).toBe(false);
    expect(cache.has("a")).toBe(true);
  });

  it("rejects a non-positive maxSize", () => {
    expect(() => new LruCache(0)).toThrow();
  });
});

describe("TtlLruCache", () => {
  it("expires entries after the TTL", () => {
    let now = 1_000;
    const cache = new TtlLruCache<string, number>(10, 100, () => now);
    cache.set("a", 1);
    now = 1_099;
    expect(cache.get("a")).toBe(1);
    now = 1_200; // past the last-read expiry (1_099 + 100)
    expect(cache.get("a")).toBeUndefined();
  });

  it("slides the expiry window on every read (sticky conversations)", () => {
    let now = 0;
    const cache = new TtlLruCache<string, number>(10, 100, () => now);
    cache.set("a", 1);
    for (let i = 0; i < 10; i++) {
      now += 90; // keep touching it before each expiry
      expect(cache.get("a")).toBe(1);
    }
    now += 101;
    expect(cache.get("a")).toBeUndefined();
  });

  it("stays bounded by maxSize", () => {
    const cache = new TtlLruCache<string, number>(2, 60_000);
    cache.set("a", 1);
    cache.set("b", 2);
    cache.set("c", 3);
    expect(cache.size).toBe(2);
  });
});

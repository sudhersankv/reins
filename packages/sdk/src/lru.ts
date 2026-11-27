/** A tiny Map-based LRU cache. No dependencies. */
export class LruCache<K, V> {
  private readonly map = new Map<K, V>();

  constructor(private readonly maxSize: number) {
    if (!Number.isInteger(maxSize) || maxSize < 1) {
      throw new Error(`LruCache maxSize must be a positive integer, got ${maxSize}`);
    }
  }

  get size(): number {
    return this.map.size;
  }

  get(key: K): V | undefined {
    const value = this.map.get(key);
    if (value === undefined) {
      return undefined;
    }
    // Refresh recency.
    this.map.delete(key);
    this.map.set(key, value);
    return value;
  }

  set(key: K, value: V): void {
    if (this.map.has(key)) {
      this.map.delete(key);
    }
    this.map.set(key, value);
    while (this.map.size > this.maxSize) {
      const oldest = this.map.keys().next();
      if (oldest.done) {
        break;
      }
      this.map.delete(oldest.value);
    }
  }

  has(key: K): boolean {
    return this.map.has(key);
  }

  delete(key: K): boolean {
    return this.map.delete(key);
  }

  clear(): void {
    this.map.clear();
  }
}

interface TtlEntry<V> {
  value: V;
  expiresAt: number;
}

/**
 * Bounded cache with a sliding TTL: entries expire `ttlMs` after their last read or write.
 * Used for sticky sessions ((key, identity, sessionId) -> resolved config).
 */
export class TtlLruCache<K, V> {
  private readonly lru: LruCache<K, TtlEntry<V>>;

  constructor(
    maxSize: number,
    private readonly ttlMs: number,
    private readonly now: () => number = Date.now,
  ) {
    this.lru = new LruCache<K, TtlEntry<V>>(maxSize);
  }

  get size(): number {
    return this.lru.size;
  }

  get(key: K): V | undefined {
    const entry = this.lru.get(key);
    if (entry === undefined) {
      return undefined;
    }
    if (entry.expiresAt <= this.now()) {
      this.lru.delete(key);
      return undefined;
    }
    entry.expiresAt = this.now() + this.ttlMs;
    return entry.value;
  }

  set(key: K, value: V): void {
    this.lru.set(key, { value, expiresAt: this.now() + this.ttlMs });
  }

  delete(key: K): boolean {
    return this.lru.delete(key);
  }

  clear(): void {
    this.lru.clear();
  }
}

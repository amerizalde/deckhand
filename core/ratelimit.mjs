// Per-host rate limiter: <=max concurrent, >=minGapMs spacing, 429 backoff, coalescing.
// Reimplements the Soranix main.js pattern for plain Node (plan M1.2).
export class RateLimiter {
  constructor({ max = 3, minGapMs = 110, backoffMs = 30000 } = {}) {
    this.max = max; this.minGapMs = minGapMs; this.backoffMs = backoffMs;
    this.buckets = new Map();
  }

  _bucket(key) {
    let b = this.buckets.get(key);
    if (!b) { b = { active: 0, last: 0, blockedUntil: 0, queue: [], inflight: new Map() }; this.buckets.set(key, b); }
    return b;
  }

  run(key, fn, dedupeKey = null) {
    const b = this._bucket(key);
    if (dedupeKey && b.inflight.has(dedupeKey)) return b.inflight.get(dedupeKey);
    const p = new Promise((resolve, reject) => {
      b.queue.push({ fn, resolve, reject });
      this._pump(b);
    });
    if (dedupeKey) {
      b.inflight.set(dedupeKey, p);
      p.finally(() => b.inflight.delete(dedupeKey)).catch(() => {}); // .finally returns a twin; swallow its rejection
    }
    return p;
  }

  _pump(b) {
    while (b.queue.length && b.active < this.max) {
      const now = Date.now();
      const gap = Math.max(0, b.blockedUntil - now, b.last + this.minGapMs - now);
      if (gap > 0) { setTimeout(() => this._pump(b), gap); break; }
      const item = b.queue.shift();
      b.active++;
      b.last = Date.now();
      (async () => {
        try {
          const out = await item.fn();
          if (out?.status === 429) { b.blockedUntil = Date.now() + this.backoffMs; throw Object.assign(new Error('429 backoff'), { status: 429 }); }
          item.resolve(out);
        } catch (e) {
          if (e?.status === 429) b.blockedUntil = Date.now() + this.backoffMs;
          item.reject(e);
        } finally {
          b.active--;
          this._pump(b);
        }
      })();
    }
  }
}

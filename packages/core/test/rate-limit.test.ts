// Tests for the in-memory rate limiter: a fixed number of calls per key per window, then a wait.
// A fake clock drives every test, so nothing sleeps.

import { describe, expect, it } from "vitest";
import { createRateLimiter } from "../src/rate-limit.js";

function clock(start = 1_000_000) {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

describe("createRateLimiter", () => {
  it("allows limit calls per window, then says how long to wait", () => {
    const c = clock();
    const limiter = createRateLimiter({ limit: 3, windowMs: 60_000, now: c.now });
    expect([limiter.take("k"), limiter.take("k"), limiter.take("k")]).toEqual([null, null, null]);
    c.advance(15_000);
    expect(limiter.take("k")).toEqual({ retryAfterSeconds: 45 });
  });

  it("rounds the wait up and never says 0", () => {
    const c = clock();
    const limiter = createRateLimiter({ limit: 1, windowMs: 1_000, now: c.now });
    limiter.take("k");
    c.advance(999);
    expect(limiter.take("k")).toEqual({ retryAfterSeconds: 1 });
  });

  it("starts a new window once the old one ends", () => {
    const c = clock();
    const limiter = createRateLimiter({ limit: 1, windowMs: 60_000, now: c.now });
    limiter.take("k");
    expect(limiter.take("k")).not.toBeNull();
    c.advance(60_000);
    expect(limiter.take("k")).toBeNull();
  });

  it("counts each key on its own", () => {
    const limiter = createRateLimiter({ limit: 1, windowMs: 60_000, now: clock().now });
    expect(limiter.take("org_1:github_get_commit")).toBeNull();
    expect(limiter.take("org_1:github_list_repos")).toBeNull();
    expect(limiter.take("org_2:github_get_commit")).toBeNull();
    expect(limiter.take("org_1:github_get_commit")).not.toBeNull();
  });

  it("drops ended windows so memory stays bounded", () => {
    const c = clock();
    const limiter = createRateLimiter({ limit: 1, windowMs: 1_000, now: c.now, maxKeys: 10 });
    for (let i = 0; i < 10; i++) limiter.take(`old_${i}`);
    c.advance(1_000);
    limiter.take("new");
    expect(limiter.size()).toBe(1);
  });

  it("refuses bad settings", () => {
    expect(() => createRateLimiter({ limit: 0, windowMs: 1_000 })).toThrow(/limit/);
    expect(() => createRateLimiter({ limit: 1, windowMs: 0 })).toThrow(/windowMs/);
  });
});

import type { Request, Response, NextFunction } from "express";
import type { ApiError } from "../shared/contracts.ts";

/**
 * Small in-memory per-visitor limit for the routes that spend model quota.
 * One instance only sees its own traffic, which is enough to stop a single
 * visitor from draining the key during a demo.
 */
export function rateLimit(opts: { windowMs: number; max: number }) {
  const hits = new Map<string, number[]>();
  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    const who = req.ip || "unknown";
    const recent = (hits.get(who) ?? []).filter((t) => now - t < opts.windowMs);
    if (recent.length >= opts.max) {
      hits.set(who, recent);
      const body: ApiError = {
        code: "slow_down",
        message: "That's a lot of requests in a short time. Give it a minute and try again.",
        retryable: true,
      };
      res.set("Retry-After", String(Math.ceil((opts.windowMs - (now - recent[0])) / 1000)));
      return res.status(429).json(body);
    }
    recent.push(now);
    hits.set(who, recent);
    if (hits.size > 5000) for (const [k, v] of hits) if (v.every((t) => now - t >= opts.windowMs)) hits.delete(k);
    next();
  };
}

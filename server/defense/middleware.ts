import type { NextFunction, Request, RequestHandler, Response } from "express";
import type { DefenseEngine } from "./engine";

const MAX_BODY_SCAN_CHARS = 32_768;
const MAX_BODY_DEPTH = 8;

/** Flatten a parsed body (keys and string values) into text for inspection. */
export function flattenBody(body: unknown): string {
  const parts: string[] = [];
  let size = 0;

  const push = (text: string) => {
    if (size >= MAX_BODY_SCAN_CHARS) return;
    const piece = text.slice(0, MAX_BODY_SCAN_CHARS - size);
    parts.push(piece);
    size += piece.length + 1;
  };

  const walk = (value: unknown, depth: number) => {
    if (size >= MAX_BODY_SCAN_CHARS || depth > MAX_BODY_DEPTH) return;
    if (typeof value === "string") {
      push(value);
    } else if (Array.isArray(value)) {
      for (const item of value) walk(item, depth + 1);
    } else if (value && typeof value === "object") {
      for (const [key, item] of Object.entries(value)) {
        push(key);
        walk(item, depth + 1);
      }
    }
  };

  walk(body, 0);
  return parts.join("\n");
}

function clientIp(req: Request): string {
  // req.ip honours Express' "trust proxy" setting, so X-Forwarded-For is only
  // believed when the operator has explicitly configured a trusted proxy.
  return req.ip ?? req.socket.remoteAddress ?? "unknown";
}

function deny(res: Response, status: number, reason: string, retryAfterSec?: number, ref?: string) {
  if (retryAfterSec) res.setHeader("Retry-After", String(retryAfterSec));
  res.status(status).json({ error: "Request blocked by Shield", reason, ref });
}

/**
 * Runs before body parsing so banned or flooding sources are rejected
 * without the server spending work on their payloads.
 */
export function defenseGate(engine: DefenseEngine): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = clientIp(req);
    const verdict = engine.gate(ip);
    if (!verdict.allow) {
      res.locals.shieldBlocked = true;
      deny(res, verdict.status, verdict.reason, verdict.retryAfterSec);
      return;
    }

    res.on("finish", () => {
      if (!res.locals.shieldBlocked) {
        engine.recordResponse(ip, res.statusCode, req.path);
      }
    });
    next();
  };
}

/** Runs after body parsing: signature inspection of URL, body and user-agent. */
export function defenseInspect(engine: DefenseEngine): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    const url = req.originalUrl ?? req.url;
    const q = url.indexOf("?");
    const result = engine.inspect({
      ip: clientIp(req),
      method: req.method,
      path: q === -1 ? url : url.slice(0, q),
      query: q === -1 ? "" : url.slice(q + 1),
      body: flattenBody(req.body),
      userAgent: String(req.headers["user-agent"] ?? ""),
    });

    if (!result.allow) {
      res.locals.shieldBlocked = true;
      deny(res, 403, result.event?.ruleName ?? "Malicious request", undefined, result.event?.id);
      return;
    }
    next();
  };
}

import fs from "fs";
import path from "path";
import type { Server as SocketIOServer } from "socket.io";
import type { BanRecord, ThreatEvent } from "../../shared/defense";
import { sdk } from "../_core/sdk";
import type { DefenseEngine } from "./engine";

const EVENT_FLUSH_MS = 250;
const SNAPSHOT_MS = 1_000;
const MAX_EVENTS_PER_FLUSH = 40;

/** In production only signed-in admins may watch or operate the defense console. */
export function isDefenseOperator(user: { role?: string } | null | undefined): boolean {
  if (process.env.NODE_ENV !== "production") return true;
  return user?.role === "admin";
}

/**
 * Real-time channel: pushes detections to dashboards the moment they happen
 * (batched every 250ms) and a full status snapshot every second.
 */
export function setupDefenseSocket(io: SocketIOServer, engine: DefenseEngine): void {
  const nsp = io.of("/defense");

  // Banned sources lose the WebSocket transport too, not just HTTP routes.
  io.engine.use((req: any, res: any, next: (err?: Error) => void) => {
    if (engine.mode === "active" && engine.isBanned(req.socket?.remoteAddress)) {
      res.writeHead(403, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Request blocked by Shield" }));
      return;
    }
    next();
  });

  nsp.use(async (socket, next) => {
    if (process.env.NODE_ENV !== "production") return next();
    try {
      const user = await sdk.authenticateRequest(socket.request as any);
      if (isDefenseOperator(user)) return next();
    } catch {
      // fall through to rejection
    }
    next(new Error("Not authorized"));
  });

  nsp.on("connection", socket => {
    socket.emit("snapshot", engine.snapshot());
    socket.emit("events", engine.recentEvents(100));
  });

  let pending: ThreatEvent[] = [];
  engine.on("event", (event: ThreatEvent) => {
    pending.push(event);
  });

  setInterval(() => {
    if (pending.length === 0) return;
    const batch = pending.slice(-MAX_EVENTS_PER_FLUSH).reverse();
    pending = [];
    nsp.emit("events", batch);
  }, EVENT_FLUSH_MS).unref();

  setInterval(() => {
    engine.sweep();
    if (nsp.sockets.size > 0) nsp.emit("snapshot", engine.snapshot());
  }, SNAPSHOT_MS).unref();

  engine.on("ban", (ban: BanRecord) => nsp.emit("ban", ban));
  engine.on("unban", (info: { ip: string; reason: string }) => nsp.emit("unban", info));
}

/**
 * Append-only JSONL audit trail of every detection and ban, so evidence
 * survives restarts. Disable with DEFENSE_AUDIT_LOG=off, or set it to a path.
 */
export function setupAuditLog(engine: DefenseEngine): void {
  const setting = process.env.DEFENSE_AUDIT_LOG;
  if (setting === "off") return;
  const file = path.resolve(setting || "logs/defense-audit.jsonl");

  let stream: fs.WriteStream;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    stream = fs.createWriteStream(file, { flags: "a" });
  } catch (error) {
    console.warn("[Shield] Audit log disabled:", error);
    return;
  }
  stream.on("error", error => console.warn("[Shield] Audit log write failed:", error));

  const write = (type: string, data: unknown) => {
    stream.write(`${JSON.stringify({ type, at: new Date().toISOString(), data })}\n`);
  };
  engine.on("event", event => write("event", event));
  engine.on("ban", ban => write("ban", ban));
  engine.on("unban", info => write("unban", info));
  engine.on("mode", mode => write("mode", { mode }));
  console.log(`[Shield] Audit log: ${file}`);
}

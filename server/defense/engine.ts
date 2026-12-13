import { EventEmitter } from "events";
import type {
  AttackerSummary,
  BanRecord,
  DefenseAction,
  DefenseMode,
  DefenseSnapshot,
  Incident,
  ThreatCategory,
  ThreatEvent,
  ThreatLevel,
  ThreatSeverity,
  TimelineBucket,
} from "../../shared/defense";
import { SEVERITY_RANK, SEVERITY_SCORE, scanRequest } from "./rules";

export interface DefenseConfig {
  mode: DefenseMode;
  /** Requests allowed per IP per flood window before it is treated as a flood. */
  floodLimit: number;
  floodWindowMs: number;
  /** Failed authentications per IP per window before it is treated as brute force. */
  authFailLimit: number;
  authFailWindowMs: number;
  /** 404 responses per IP per window before it is treated as enumeration. */
  notFoundLimit: number;
  notFoundWindowMs: number;
  /** Threat score at which an IP is banned. */
  banThreshold: number;
  /** Ban length per repeat offense (last entry repeats). */
  banDurationsMs: number[];
  /** Threat score halves after this long without new detections. */
  scoreHalfLifeMs: number;
  /** IPs that are never banned or rate limited (malicious requests are still blocked). */
  allowlist: string[];
  now: () => number;
}

export const DEFAULT_CONFIG: DefenseConfig = {
  mode: "active",
  floodLimit: 300,
  floodWindowMs: 10_000,
  authFailLimit: 8,
  authFailWindowMs: 60_000,
  notFoundLimit: 25,
  notFoundWindowMs: 30_000,
  banThreshold: 100,
  banDurationsMs: [5 * 60_000, 30 * 60_000, 2 * 3_600_000, 24 * 3_600_000],
  scoreHalfLifeMs: 5 * 60_000,
  allowlist: ["127.0.0.1", "::1"],
  now: Date.now,
};

export interface RequestSample {
  ip: string;
  method: string;
  path: string;
  /** Raw query string without the leading "?". */
  query?: string;
  /** Request body flattened to text. */
  body?: string;
  userAgent?: string;
  synthetic?: boolean;
}

export type GateResult =
  | { allow: true }
  | { allow: false; status: 403 | 429; reason: string; retryAfterSec: number };

export interface InspectResult {
  allow: boolean;
  event?: ThreatEvent;
}

interface Window {
  start: number;
  count: number;
}

interface IpState {
  ip: string;
  score: number;
  scoreAt: number;
  lastSeen: number;
  threats: number;
  blocked: number;
  offenses: number;
  synthetic: boolean;
  flood: Window;
  authFail: Window;
  notFound: Window;
  /** ruleId -> last time an event was emitted, to keep storms out of the feed. */
  lastEmit: Map<string, number>;
}

interface BehaviourRule {
  id: string;
  name: string;
  category: ThreatCategory;
  severity: ThreatSeverity;
}

const FLOOD_RULE: BehaviourRule = {
  id: "rate-flood",
  name: "Request rate exceeded",
  category: "flood",
  severity: "high",
};
const BRUTE_RULE: BehaviourRule = {
  id: "auth-bruteforce",
  name: "Repeated authentication failures",
  category: "bruteforce",
  severity: "high",
};
const ENUM_RULE: BehaviourRule = {
  id: "path-enumeration",
  name: "Excessive not-found responses",
  category: "enumeration",
  severity: "medium",
};

const BUCKET_MS = 5_000;
const MAX_BUCKETS = 60;
const MAX_EVENTS = 500;
const MAX_INCIDENTS = 200;
const MAX_TRACKED_IPS = 20_000;
const INCIDENT_GAP_MS = 5 * 60_000;
const EVENT_THROTTLE_MS = 400;
const IDLE_IP_MS = 15 * 60_000;

export function normalizeIp(ip: string | undefined | null): string {
  if (!ip) return "unknown";
  return ip.startsWith("::ffff:") ? ip.slice(7) : ip;
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/**
 * Autonomous defense agent. Watches every request, detects attacks by
 * signature and by behaviour, and decides on its own whether to observe,
 * block the request, or ban the source.
 *
 * Emits: "event" (ThreatEvent), "ban" (BanRecord), "unban" ({ip, reason}),
 * "mode" (DefenseMode).
 */
export class DefenseEngine extends EventEmitter {
  readonly config: DefenseConfig;
  private readonly startedAt: number;
  private ips = new Map<string, IpState>();
  private bans = new Map<string, BanRecord>();
  private events: ThreatEvent[] = [];
  private incidents: Incident[] = [];
  private buckets = new Map<number, TimelineBucket>();
  private categories: Partial<Record<ThreatCategory, number>> = {};
  private totals = {
    requests: 0,
    allowed: 0,
    blocked: 0,
    threats: 0,
    syntheticThreats: 0,
    bansIssued: 0,
  };
  private seq = 0;

  constructor(config: Partial<DefenseConfig> = {}) {
    super();
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.startedAt = this.config.now();
  }

  // ---------------------------------------------------------------- public

  get mode(): DefenseMode {
    return this.config.mode;
  }

  setMode(mode: DefenseMode): void {
    if (mode === this.config.mode) return;
    this.config.mode = mode;
    this.emit("mode", mode);
  }

  /**
   * First checkpoint, run before the request body is parsed: rejects banned
   * sources and detects floods.
   */
  gate(rawIp: string, synthetic = false): GateResult {
    const now = this.config.now();
    const ip = normalizeIp(rawIp);
    const st = this.state(ip, now, synthetic);
    this.totals.requests++;

    const ban = this.activeBan(ip, now);
    if (ban && this.config.mode === "active") {
      ban.rejected++;
      this.countBlocked(st, now);
      return {
        allow: false,
        status: 403,
        reason: `Source banned: ${ban.reason}`,
        retryAfterSec: Math.max(1, Math.ceil((ban.until - now) / 1000)),
      };
    }

    if (!this.isAllowlisted(ip)) {
      const count = this.bump(st.flood, now, this.config.floodWindowMs);
      if (count > this.config.floodLimit) {
        const action = this.raise(st, now, FLOOD_RULE, {
          method: "*",
          path: "*",
          evidence: `${count} requests in ${this.config.floodWindowMs / 1000}s (limit ${this.config.floodLimit})`,
          userAgent: "",
          synthetic,
          forceBan: true,
        }).action;
        if (action !== "observed") {
          this.countBlocked(st, now);
          return {
            allow: false,
            status: 429,
            reason: "Rate limit exceeded",
            retryAfterSec: Math.ceil(this.config.floodWindowMs / 1000),
          };
        }
      }
    }
    return { allow: true };
  }

  /** Second checkpoint: signature inspection of the full request. */
  inspect(sample: RequestSample): InspectResult {
    const now = this.config.now();
    const ip = normalizeIp(sample.ip);
    const st = this.state(ip, now, sample.synthetic === true);

    const matches = scanRequest({
      path: sample.path,
      query: sample.query ?? "",
      body: sample.body ?? "",
      userAgent: sample.userAgent ?? "",
    });

    if (matches.length === 0) {
      this.totals.allowed++;
      this.bucket(now).allowed++;
      return { allow: true };
    }

    const primary = matches[0];
    const { action, event } = this.raise(st, now, primary.rule, {
      method: sample.method,
      path: sample.path,
      evidence: primary.evidence,
      userAgent: sample.userAgent ?? "",
      synthetic: sample.synthetic === true,
    });

    if (action === "observed") {
      this.totals.allowed++;
      this.bucket(now).allowed++;
      return { allow: true, event };
    }
    this.countBlocked(st, now);
    return { allow: false, event };
  }

  /**
   * Feed back the response status so the agent can spot brute force
   * (repeated 401s) and enumeration (repeated 404s).
   */
  recordResponse(rawIp: string, status: number, path: string, synthetic = false): void {
    if (status !== 401 && status !== 404) return;
    const now = this.config.now();
    const ip = normalizeIp(rawIp);
    if (this.isAllowlisted(ip)) return;
    const st = this.state(ip, now, synthetic);

    if (status === 401) {
      const count = this.bump(st.authFail, now, this.config.authFailWindowMs);
      if (count >= this.config.authFailLimit) {
        this.raise(st, now, BRUTE_RULE, {
          method: "*",
          path,
          evidence: `${count} failed logins in ${this.config.authFailWindowMs / 1000}s`,
          userAgent: "",
          synthetic,
          forceBan: true,
        });
      }
    } else {
      const count = this.bump(st.notFound, now, this.config.notFoundWindowMs);
      if (count >= this.config.notFoundLimit) {
        this.raise(st, now, ENUM_RULE, {
          method: "*",
          path,
          evidence: `${count} not-found responses in ${this.config.notFoundWindowMs / 1000}s`,
          userAgent: "",
          synthetic,
          forceBan: true,
        });
      }
    }
  }

  isBanned(rawIp: string): boolean {
    return this.activeBan(normalizeIp(rawIp), this.config.now()) !== undefined;
  }

  unban(rawIp: string, reason = "manual"): boolean {
    const ip = normalizeIp(rawIp);
    if (!this.bans.delete(ip)) return false;
    const st = this.ips.get(ip);
    if (st) {
      st.score = 0;
      st.flood.count = 0;
      st.authFail.count = 0;
      st.notFound.count = 0;
    }
    this.emit("unban", { ip, reason });
    return true;
  }

  /** Expire bans and forget idle sources. Call periodically. */
  sweep(): void {
    const now = this.config.now();
    this.bans.forEach((ban, ip) => {
      if (ban.until <= now) {
        this.bans.delete(ip);
        this.emit("unban", { ip, reason: "expired" });
      }
    });
    this.ips.forEach((st, ip) => {
      if (now - st.lastSeen > IDLE_IP_MS && !this.bans.has(ip) && st.offenses === 0) {
        this.ips.delete(ip);
      }
    });
  }

  recentEvents(limit = 100): ThreatEvent[] {
    return this.events.slice(-limit).reverse();
  }

  snapshot(): DefenseSnapshot {
    const now = this.config.now();
    this.bans.forEach((ban, ip) => {
      if (ban.until <= now) this.bans.delete(ip);
    });

    const currentKey = Math.floor(now / BUCKET_MS);
    const timeline: TimelineBucket[] = [];
    for (let k = currentKey - MAX_BUCKETS + 1; k <= currentKey; k++) {
      const b = this.buckets.get(k);
      timeline.push({ t: k * BUCKET_MS, allowed: b?.allowed ?? 0, blocked: b?.blocked ?? 0 });
    }

    const topAttackers: AttackerSummary[] = [];
    this.ips.forEach(st => {
      if (st.threats === 0) return;
      topAttackers.push({
        ip: st.ip,
        threats: st.threats,
        blocked: st.blocked,
        score: Math.round(this.decayedScore(st, now)),
        banned: this.bans.has(st.ip),
        synthetic: st.synthetic,
      });
    });
    topAttackers.sort((a, b) => b.threats - a.threats || b.blocked - a.blocked);

    return {
      mode: this.config.mode,
      startedAt: this.startedAt,
      now,
      threatLevel: this.threatLevel(now),
      totals: { ...this.totals, trackedIps: this.ips.size },
      bucketMs: BUCKET_MS,
      timeline,
      categories: { ...this.categories },
      topAttackers: topAttackers.slice(0, 10),
      incidents: this.incidents.slice(-50).reverse(),
      bans: Array.from(this.bans.values()).sort((a, b) => b.since - a.since),
      config: {
        floodLimit: this.config.floodLimit,
        floodWindowMs: this.config.floodWindowMs,
        authFailLimit: this.config.authFailLimit,
        authFailWindowMs: this.config.authFailWindowMs,
        notFoundLimit: this.config.notFoundLimit,
        notFoundWindowMs: this.config.notFoundWindowMs,
        banThreshold: this.config.banThreshold,
        banDurationsMs: [...this.config.banDurationsMs],
        allowlist: [...this.config.allowlist],
      },
    };
  }

  // --------------------------------------------------------------- private

  private isAllowlisted(ip: string): boolean {
    return this.config.allowlist.includes(ip);
  }

  private activeBan(ip: string, now: number): BanRecord | undefined {
    const ban = this.bans.get(ip);
    if (!ban) return undefined;
    if (ban.until <= now) {
      this.bans.delete(ip);
      this.emit("unban", { ip, reason: "expired" });
      return undefined;
    }
    return ban;
  }

  private state(ip: string, now: number, synthetic: boolean): IpState {
    let st = this.ips.get(ip);
    if (!st) {
      if (this.ips.size >= MAX_TRACKED_IPS) this.evict();
      st = {
        ip,
        score: 0,
        scoreAt: now,
        lastSeen: now,
        threats: 0,
        blocked: 0,
        offenses: 0,
        synthetic,
        flood: { start: now, count: 0 },
        authFail: { start: now, count: 0 },
        notFound: { start: now, count: 0 },
        lastEmit: new Map(),
      };
      this.ips.set(ip, st);
    }
    st.lastSeen = now;
    return st;
  }

  /** Bound memory under address-spraying: drop the oldest harmless sources. */
  private evict(): void {
    let removed = 0;
    const target = Math.ceil(MAX_TRACKED_IPS / 10);
    const keys = Array.from(this.ips.keys());
    for (const ip of keys) {
      if (removed >= target) break;
      const st = this.ips.get(ip)!;
      if (st.threats === 0 && !this.bans.has(ip)) {
        this.ips.delete(ip);
        removed++;
      }
    }
    for (const ip of keys) {
      if (removed >= target) break;
      if (this.ips.has(ip) && !this.bans.has(ip)) {
        this.ips.delete(ip);
        removed++;
      }
    }
  }

  private bump(win: Window, now: number, windowMs: number): number {
    if (now - win.start >= windowMs) {
      win.start = now;
      win.count = 0;
    }
    return ++win.count;
  }

  private bucket(now: number): TimelineBucket {
    const key = Math.floor(now / BUCKET_MS);
    let b = this.buckets.get(key);
    if (!b) {
      b = { t: key * BUCKET_MS, allowed: 0, blocked: 0 };
      this.buckets.set(key, b);
      if (this.buckets.size > MAX_BUCKETS * 2) {
        const cutoff = key - MAX_BUCKETS;
        this.buckets.forEach((_, k) => {
          if (k < cutoff) this.buckets.delete(k);
        });
      }
    }
    return b;
  }

  private countBlocked(st: IpState, now: number): void {
    st.blocked++;
    this.totals.blocked++;
    this.bucket(now).blocked++;
  }

  private decayedScore(st: IpState, now: number): number {
    const elapsed = Math.max(0, now - st.scoreAt);
    return st.score * Math.pow(0.5, elapsed / this.config.scoreHalfLifeMs);
  }

  /** Record a detection and decide the response. */
  private raise(
    st: IpState,
    now: number,
    rule: BehaviourRule,
    ctx: {
      method: string;
      path: string;
      evidence: string;
      userAgent: string;
      synthetic: boolean;
      forceBan?: boolean;
    }
  ): { action: DefenseAction; event?: ThreatEvent } {
    st.score = this.decayedScore(st, now) + SEVERITY_SCORE[rule.severity];
    st.scoreAt = now;
    st.threats++;
    this.totals.threats++;
    if (ctx.synthetic) this.totals.syntheticThreats++;
    this.categories[rule.category] = (this.categories[rule.category] ?? 0) + 1;

    let action: DefenseAction = "observed";
    if (this.config.mode === "active") {
      const allowlisted = this.isAllowlisted(st.ip);
      if (ctx.forceBan) {
        // Behavioural detections (flood, brute force) have no single request
        // to block: the only meaningful response is to ban the source.
        action = allowlisted ? "observed" : "banned";
      } else if (!allowlisted && st.score >= this.config.banThreshold) {
        action = "banned";
      } else if (SEVERITY_RANK[rule.severity] >= SEVERITY_RANK.medium) {
        action = "blocked";
      }
    }

    const alreadyBanned = this.bans.has(st.ip);
    if (action === "banned" && !alreadyBanned) {
      this.ban(st, now, rule, ctx.synthetic);
    }

    this.trackIncident(st.ip, now, rule, action, ctx);

    // Throttle the live feed per source+rule; a new ban is always reported.
    const last = st.lastEmit.get(rule.id) ?? 0;
    const isNewBan = action === "banned" && !alreadyBanned;
    if (!isNewBan && now - last < EVENT_THROTTLE_MS) {
      return { action };
    }
    st.lastEmit.set(rule.id, now);

    const event: ThreatEvent = {
      id: `evt_${now.toString(36)}_${(this.seq++).toString(36)}`,
      ts: now,
      ip: st.ip,
      category: rule.category,
      ruleId: rule.id,
      ruleName: rule.name,
      severity: rule.severity,
      action,
      method: ctx.method,
      path: clip(ctx.path, 200),
      evidence: clip(ctx.evidence, 160),
      userAgent: clip(ctx.userAgent, 120),
      synthetic: ctx.synthetic,
    };
    this.events.push(event);
    if (this.events.length > MAX_EVENTS) this.events.splice(0, this.events.length - MAX_EVENTS);
    this.emit("event", event);
    return { action, event };
  }

  private ban(st: IpState, now: number, rule: BehaviourRule, synthetic: boolean): void {
    const durations = this.config.banDurationsMs;
    const duration = durations[Math.min(st.offenses, durations.length - 1)];
    st.offenses++;
    st.score = 0;
    st.scoreAt = now;
    const record: BanRecord = {
      ip: st.ip,
      reason: rule.name,
      category: rule.category,
      since: now,
      until: now + duration,
      offense: st.offenses,
      rejected: 0,
      synthetic,
    };
    this.bans.set(st.ip, record);
    this.totals.bansIssued++;
    this.emit("ban", record);
  }

  private trackIncident(
    ip: string,
    now: number,
    rule: BehaviourRule,
    action: DefenseAction,
    ctx: { evidence: string; synthetic: boolean }
  ): void {
    const rank: Record<DefenseAction, number> = { observed: 0, blocked: 1, banned: 2 };
    for (let i = this.incidents.length - 1; i >= 0; i--) {
      const inc = this.incidents[i];
      if (now - inc.lastSeen > INCIDENT_GAP_MS) break;
      if (inc.ip === ip && inc.category === rule.category) {
        inc.count++;
        inc.lastSeen = now;
        if (SEVERITY_RANK[rule.severity] > SEVERITY_RANK[inc.severity]) inc.severity = rule.severity;
        if (rank[action] > rank[inc.action]) inc.action = action;
        // Keep the most recently active incident last.
        this.incidents.splice(i, 1);
        this.incidents.push(inc);
        return;
      }
    }
    this.incidents.push({
      id: `inc_${now.toString(36)}_${(this.seq++).toString(36)}`,
      ip,
      category: rule.category,
      severity: rule.severity,
      action,
      count: 1,
      firstSeen: now,
      lastSeen: now,
      sample: clip(ctx.evidence, 160),
      synthetic: ctx.synthetic,
    });
    if (this.incidents.length > MAX_INCIDENTS) {
      this.incidents.splice(0, this.incidents.length - MAX_INCIDENTS);
    }
  }

  private threatLevel(now: number): ThreatLevel {
    let count = 0;
    let critical = false;
    for (let i = this.events.length - 1; i >= 0; i--) {
      const e = this.events[i];
      if (now - e.ts > 60_000) break;
      count++;
      if (e.severity === "critical") critical = true;
    }
    if (count >= 40) return "critical";
    if (count >= 10 || critical) return "high";
    if (count > 0) return "elevated";
    return "low";
  }
}

let instance: DefenseEngine | null = null;

function envInt(name: string, fallback: number): number {
  const value = parseInt(process.env[name] ?? "", 10);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export function getDefenseEngine(): DefenseEngine {
  if (!instance) {
    const extra = (process.env.DEFENSE_ALLOWLIST ?? "")
      .split(",")
      .map(s => s.trim())
      .filter(Boolean);
    instance = new DefenseEngine({
      mode: process.env.DEFENSE_MODE === "monitor" ? "monitor" : "active",
      floodLimit: envInt("DEFENSE_FLOOD_LIMIT", DEFAULT_CONFIG.floodLimit),
      allowlist: [...DEFAULT_CONFIG.allowlist, ...extra],
    });
  }
  return instance;
}

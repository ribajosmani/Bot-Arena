/**
 * Shared types for the Shield defense system (server + client).
 */

export type DefenseMode = "active" | "monitor";

export type ThreatSeverity = "low" | "medium" | "high" | "critical";

export type ThreatCategory =
  | "sqli"
  | "xss"
  | "traversal"
  | "cmdi"
  | "rce"
  | "nosqli"
  | "ssrf"
  | "probe"
  | "scanner"
  | "flood"
  | "bruteforce"
  | "enumeration";

/** What the defense agent did about a detection. */
export type DefenseAction = "observed" | "blocked" | "banned";

export type ThreatLevel = "low" | "elevated" | "high" | "critical";

export const CATEGORY_LABELS: Record<ThreatCategory, string> = {
  sqli: "SQL Injection",
  xss: "Cross-Site Scripting",
  traversal: "Path Traversal",
  cmdi: "Command Injection",
  rce: "Remote Code Execution",
  nosqli: "NoSQL Injection",
  ssrf: "SSRF",
  probe: "Sensitive Path Probe",
  scanner: "Scanner Tool",
  flood: "Request Flood (DoS)",
  bruteforce: "Brute Force",
  enumeration: "Path Enumeration",
};

export interface ThreatEvent {
  id: string;
  ts: number;
  ip: string;
  category: ThreatCategory;
  ruleId: string;
  ruleName: string;
  severity: ThreatSeverity;
  action: DefenseAction;
  method: string;
  path: string;
  /** The fragment of the request that matched (truncated). */
  evidence: string;
  userAgent: string;
  /** True when produced by a drill, not by real network traffic. */
  synthetic: boolean;
}

export interface Incident {
  id: string;
  ip: string;
  category: ThreatCategory;
  severity: ThreatSeverity;
  action: DefenseAction;
  count: number;
  firstSeen: number;
  lastSeen: number;
  sample: string;
  synthetic: boolean;
}

export interface BanRecord {
  ip: string;
  reason: string;
  category: ThreatCategory;
  since: number;
  until: number;
  /** How many times this IP has been banned (drives escalation). */
  offense: number;
  /** Requests rejected while the ban was in force. */
  rejected: number;
  synthetic: boolean;
}

export interface TimelineBucket {
  t: number;
  allowed: number;
  blocked: number;
}

export interface AttackerSummary {
  ip: string;
  threats: number;
  blocked: number;
  score: number;
  banned: boolean;
  synthetic: boolean;
}

export interface DefenseSnapshot {
  mode: DefenseMode;
  startedAt: number;
  now: number;
  threatLevel: ThreatLevel;
  totals: {
    requests: number;
    allowed: number;
    blocked: number;
    threats: number;
    syntheticThreats: number;
    bansIssued: number;
    trackedIps: number;
  };
  bucketMs: number;
  timeline: TimelineBucket[];
  categories: Partial<Record<ThreatCategory, number>>;
  topAttackers: AttackerSummary[];
  incidents: Incident[];
  bans: BanRecord[];
  config: {
    floodLimit: number;
    floodWindowMs: number;
    authFailLimit: number;
    authFailWindowMs: number;
    notFoundLimit: number;
    notFoundWindowMs: number;
    banThreshold: number;
    banDurationsMs: number[];
    allowlist: string[];
  };
}

export const DRILL_SCENARIOS = [
  "sqli",
  "xss",
  "traversal",
  "cmdi",
  "scanner",
  "bruteforce",
  "flood",
  "full",
] as const;

export type DrillScenario = (typeof DRILL_SCENARIOS)[number];

export const DRILL_LABELS: Record<DrillScenario, string> = {
  sqli: "SQL Injection",
  xss: "XSS",
  traversal: "Path Traversal",
  cmdi: "Command Injection",
  scanner: "Recon Scanner",
  bruteforce: "Brute Force",
  flood: "DoS Flood",
  full: "Full Attack Wave",
};

import type { ThreatCategory, ThreatSeverity } from "../../shared/defense";

export interface SignatureRule {
  id: string;
  name: string;
  category: ThreatCategory;
  severity: ThreatSeverity;
  pattern: RegExp;
  /** Which parts of the request this rule looks at. */
  targets: Array<"path" | "query" | "body" | "ua">;
}

/**
 * Points added to a source's threat score per detection. Scores decay over
 * time, so values leave headroom: two high-severity hits (or four medium
 * ones) in quick succession still cross the default ban threshold of 100.
 */
export const SEVERITY_SCORE: Record<ThreatSeverity, number> = {
  low: 10,
  medium: 30,
  high: 60,
  critical: 80,
};

export const SEVERITY_RANK: Record<ThreatSeverity, number> = {
  low: 0,
  medium: 1,
  high: 2,
  critical: 3,
};

const CONTENT: SignatureRule["targets"] = ["path", "query", "body"];
const SHELL_CMDS =
  "cat|ls|id|whoami|uname|wget|curl|nc|ncat|bash|sh|zsh|ping|powershell|cmd\\.exe|python\\d?|perl|rm|chmod";

/**
 * Signatures run against a normalized (decoded, lower-cased) copy of the
 * request, so patterns are written in lower case.
 */
export const SIGNATURE_RULES: SignatureRule[] = [
  // --- SQL injection ---
  {
    id: "sqli-union",
    name: "UNION SELECT injection",
    category: "sqli",
    severity: "high",
    pattern: /\bunion\b\s+(?:all\s+)?select\b/,
    targets: CONTENT,
  },
  {
    id: "sqli-tautology",
    name: "Boolean tautology (OR 1=1)",
    category: "sqli",
    severity: "high",
    pattern:
      /(?:'|"|\b)\s*(?:or|and)\s+(?:'[^']*'|"[^"]*"|\d+)\s*=\s*(?:'[^']*'?|"[^"]*"?|\d+)/,
    targets: CONTENT,
  },
  {
    id: "sqli-stacked",
    name: "Stacked SQL statement",
    category: "sqli",
    severity: "high",
    pattern:
      /;\s*(?:drop|alter|truncate)\s+(?:table|database)\b|;\s*(?:delete\s+from|insert\s+into|update\s+\w+\s+set)\b/,
    targets: CONTENT,
  },
  {
    id: "sqli-time",
    name: "Time-based blind SQLi",
    category: "sqli",
    severity: "high",
    pattern: /\b(?:sleep|benchmark|pg_sleep)\s*\(\s*\d|\bwaitfor\s+delay\b/,
    targets: CONTENT,
  },
  {
    id: "sqli-schema",
    name: "Schema enumeration",
    category: "sqli",
    severity: "high",
    pattern: /\binformation_schema\b|\bsqlite_master\b|\bpg_catalog\b/,
    targets: CONTENT,
  },
  {
    id: "sqli-comment",
    name: "Quote + SQL comment terminator",
    category: "sqli",
    severity: "high",
    pattern: /'\s*(?:--|#)\s*$|'\s*--\s/,
    targets: ["query", "body"],
  },

  // --- XSS ---
  {
    id: "xss-script",
    name: "Script tag injection",
    category: "xss",
    severity: "high",
    pattern: /<\s*script\b|<\s*\/\s*script\s*>/,
    targets: CONTENT,
  },
  {
    id: "xss-handler",
    name: "Inline event handler",
    category: "xss",
    severity: "high",
    pattern:
      /<[a-z][^>]*\bon(?:error|load|click|mouseover|focus|toggle|begin|animationstart)\s*=/,
    targets: CONTENT,
  },
  {
    id: "xss-jsuri",
    name: "javascript: URI",
    category: "xss",
    severity: "high",
    pattern: /(?:href|src|action|formaction|data)\s*=\s*["']?\s*javascript:|^javascript:/,
    targets: CONTENT,
  },
  {
    id: "xss-frame",
    name: "Frame/object injection",
    category: "xss",
    severity: "high",
    pattern: /<\s*(?:iframe|object|embed)\b/,
    targets: CONTENT,
  },

  // --- Path traversal / LFI ---
  {
    id: "trav-dotdot",
    name: "Directory traversal sequence",
    category: "traversal",
    severity: "high",
    pattern: /(?:^|[\/\\=])\.\.[\/\\]/,
    targets: CONTENT,
  },
  {
    id: "trav-sysfile",
    name: "System file access",
    category: "traversal",
    severity: "high",
    pattern:
      /\/etc\/(?:passwd|shadow|hosts)\b|\/proc\/self\/|\bc:[\/\\]windows[\/\\]|\bboot\.ini\b|\bwin\.ini\b/,
    targets: CONTENT,
  },

  // --- Command injection / RCE ---
  {
    id: "cmdi-chain",
    name: "Shell command chaining",
    category: "cmdi",
    severity: "critical",
    pattern: new RegExp(
      `(?:[;|\`]|&&|\\|\\|)\\s*(?:/(?:usr/)?bin/)?(?:${SHELL_CMDS})(?=[\\s;|&\`/]|$)`
    ),
    targets: CONTENT,
  },
  {
    id: "cmdi-subshell",
    name: "Command substitution",
    category: "cmdi",
    severity: "critical",
    pattern: new RegExp(`\\$\\(\\s*(?:${SHELL_CMDS})\\b|\`\\s*(?:${SHELL_CMDS})\\b[^\`]*\``),
    targets: CONTENT,
  },
  {
    id: "rce-jndi",
    name: "JNDI lookup (Log4Shell)",
    category: "rce",
    severity: "critical",
    pattern: /\$\{\s*(?:jndi\s*:|(?:lower|upper|env|sys|date)\s*:)/,
    targets: ["path", "query", "body", "ua"],
  },
  {
    id: "rce-proto",
    name: "Prototype pollution",
    category: "rce",
    severity: "high",
    pattern: /__proto__|constructor\s*[.\[]\s*["']?prototype/,
    targets: ["query", "body"],
  },

  // --- NoSQL injection ---
  {
    id: "nosqli-operator",
    name: "NoSQL operator injection",
    category: "nosqli",
    severity: "high",
    pattern: /\[\$(?:ne|gt|gte|lt|lte|regex|where|nin|in)\]|^\$(?:where|ne|regex)$/m,
    targets: ["query", "body"],
  },

  // --- SSRF ---
  {
    id: "ssrf-metadata",
    name: "Cloud metadata endpoint",
    category: "ssrf",
    severity: "high",
    pattern: /169\.254\.169\.254|metadata\.google\.internal/,
    targets: CONTENT,
  },
  {
    id: "ssrf-scheme",
    name: "Dangerous URL scheme",
    category: "ssrf",
    severity: "medium",
    pattern: /\b(?:file|gopher|dict|ldap):\/\//,
    targets: ["query", "body"],
  },

  // --- Recon ---
  {
    id: "probe-sensitive",
    name: "Sensitive file/path probe",
    category: "probe",
    severity: "medium",
    pattern:
      /^\/+(?:\.env(?:\.|$)|\.git(?:\/|$)|\.aws\/|\.ssh\/|\.htaccess|\.htpasswd|\.ds_store|wp-admin|wp-login\.php|wp-content|xmlrpc\.php|phpmyadmin|pma\/|server-status|actuator(?:\/|$)|cgi-bin\/|vendor\/phpunit|config\.php|phpinfo\.php|backup\.sql|dump\.sql|id_rsa)/,
    targets: ["path"],
  },
  {
    id: "scanner-ua",
    name: "Attack tool user-agent",
    category: "scanner",
    severity: "medium",
    pattern:
      /\b(?:sqlmap|nikto|nmap|masscan|nuclei|wpscan|dirbuster|gobuster|acunetix|nessus|zgrab|hydra|ffuf|feroxbuster|openvas|havij)\b/,
    targets: ["ua"],
  },
];

function safeDecode(input: string): string {
  try {
    return decodeURIComponent(input);
  } catch {
    // Malformed escapes: decode what we can, leave the rest.
    return input.replace(/%([0-9a-fA-F]{2})/g, (_, hex) =>
      String.fromCharCode(parseInt(hex, 16))
    );
  }
}

/**
 * Canonicalize input before matching so trivial evasions (double URL
 * encoding, mixed case, inline SQL comments, null bytes) do not bypass rules.
 */
export function normalize(input: string, isQuery = false): string {
  let out = isQuery ? input.replace(/\+/g, " ") : input;
  for (let i = 0; i < 2; i++) {
    const decoded = safeDecode(out);
    if (decoded === out) break;
    out = decoded;
  }
  return out
    .replace(/\0/g, "")
    .replace(/\/\*.*?\*\//g, " ")
    .replace(/&(?:lt|#0*60|#x0*3c);?/gi, "<")
    .replace(/&(?:gt|#0*62|#x0*3e);?/gi, ">")
    .toLowerCase();
}

export interface RuleMatch {
  rule: SignatureRule;
  evidence: string;
}

export interface ScanInput {
  path: string;
  query: string;
  body: string;
  userAgent: string;
}

/** Returns every matching rule, most severe first. */
export function scanRequest(input: ScanInput): RuleMatch[] {
  const fields = {
    path: normalize(input.path),
    query: normalize(input.query, true),
    body: normalize(input.body),
    ua: input.userAgent.toLowerCase(),
  };

  const matches: RuleMatch[] = [];
  for (const rule of SIGNATURE_RULES) {
    for (const target of rule.targets) {
      const value = fields[target];
      if (!value) continue;
      const m = rule.pattern.exec(value);
      if (m) {
        const start = Math.max(0, m.index - 20);
        matches.push({
          rule,
          evidence: value.slice(start, m.index + m[0].length + 40).trim(),
        });
        break;
      }
    }
  }
  return matches.sort(
    (a, b) => SEVERITY_RANK[b.rule.severity] - SEVERITY_RANK[a.rule.severity]
  );
}

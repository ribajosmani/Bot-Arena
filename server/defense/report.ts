import {
  CATEGORY_LABELS,
  type DefenseSnapshot,
  type ThreatCategory,
  type ThreatEvent,
} from "../../shared/defense";

const RECOMMENDATIONS: Record<ThreatCategory, string> = {
  sqli: "Confirm every database query uses parameterized statements (Drizzle query builder, no string-built SQL).",
  xss: "Keep rendering user content through React escaping; avoid dangerouslySetInnerHTML and add a Content-Security-Policy header.",
  traversal: "Never build file paths from user input; resolve and verify paths stay inside an allowed directory.",
  cmdi: "Do not pass user input to shell commands; use execFile with argument arrays if a subprocess is unavoidable.",
  rce: "Patch dependencies promptly and reject unexpected object keys (__proto__, constructor) at input validation.",
  nosqli: "Validate input types with zod so objects cannot be supplied where strings are expected.",
  ssrf: "Restrict outbound fetches to an allowlist of hosts and block link-local/metadata addresses.",
  probe: "Make sure .env, .git and backup files are never deployed inside the web root.",
  scanner: "Automated scanners are probing the service; keep it patched and consider an upstream WAF/CDN.",
  flood: "Add upstream rate limiting (CDN / reverse proxy) so volumetric floods are absorbed before reaching Node.",
  bruteforce: "Enforce MFA and account lockout on login; alert on repeated failures per account, not only per IP.",
  enumeration: "Return uniform 404s and avoid exposing predictable admin or debug routes.",
};

function iso(ts: number): string {
  return new Date(ts).toISOString();
}

function duration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}

/** Make untrusted request data safe to embed in a markdown table cell. */
function cell(text: string): string {
  return `\`${text.replace(/[`|\r\n]/g, " ")}\``;
}

export function buildReport(snapshot: DefenseSnapshot, events: ThreatEvent[]): string {
  const { totals } = snapshot;
  const realThreats = totals.threats - totals.syntheticThreats;
  const blockRate = totals.requests > 0 ? ((totals.blocked / totals.requests) * 100).toFixed(1) : "0.0";
  const lines: string[] = [];

  lines.push("# Shield Defense Report");
  lines.push("");
  lines.push(`- **Generated:** ${iso(snapshot.now)}`);
  lines.push(`- **Monitoring since:** ${iso(snapshot.startedAt)} (${duration(snapshot.now - snapshot.startedAt)})`);
  lines.push(`- **Mode:** ${snapshot.mode === "active" ? "ACTIVE (auto-defend)" : "MONITOR (detect only)"}`);
  lines.push(`- **Current threat level:** ${snapshot.threatLevel.toUpperCase()}`);
  lines.push("");

  lines.push("## Summary");
  lines.push("");
  lines.push("| Metric | Value |");
  lines.push("|---|---|");
  lines.push(`| Requests inspected | ${totals.requests} |`);
  lines.push(`| Allowed | ${totals.allowed} |`);
  lines.push(`| Blocked | ${totals.blocked} (${blockRate}%) |`);
  lines.push(`| Threat detections | ${totals.threats} |`);
  lines.push(`| — from real traffic | ${realThreats} |`);
  lines.push(`| — from drills (synthetic) | ${totals.syntheticThreats} |`);
  lines.push(`| Bans issued | ${totals.bansIssued} |`);
  lines.push(`| Bans active now | ${snapshot.bans.length} |`);
  lines.push("");

  const categories = (Object.entries(snapshot.categories) as [ThreatCategory, number][]).sort(
    (a, b) => b[1] - a[1]
  );

  lines.push("## Detections by attack type");
  lines.push("");
  if (categories.length === 0) {
    lines.push("No attacks detected in this period.");
  } else {
    lines.push("| Attack type | Detections |");
    lines.push("|---|---|");
    for (const [category, count] of categories) {
      lines.push(`| ${CATEGORY_LABELS[category]} | ${count} |`);
    }
  }
  lines.push("");

  lines.push("## Top sources");
  lines.push("");
  if (snapshot.topAttackers.length === 0) {
    lines.push("None.");
  } else {
    lines.push("| Source IP | Detections | Requests blocked | Status | Origin |");
    lines.push("|---|---|---|---|---|");
    for (const a of snapshot.topAttackers) {
      lines.push(
        `| ${cell(a.ip)} | ${a.threats} | ${a.blocked} | ${a.banned ? "BANNED" : "watching"} | ${a.synthetic ? "drill" : "real"} |`
      );
    }
  }
  lines.push("");

  lines.push("## Incidents");
  lines.push("");
  if (snapshot.incidents.length === 0) {
    lines.push("None.");
  } else {
    lines.push("| Last seen | Source | Attack | Severity | Hits | Response | Origin | Sample |");
    lines.push("|---|---|---|---|---|---|---|---|");
    for (const inc of snapshot.incidents) {
      lines.push(
        `| ${iso(inc.lastSeen)} | ${cell(inc.ip)} | ${CATEGORY_LABELS[inc.category]} | ${inc.severity} | ${inc.count} | ${inc.action} | ${inc.synthetic ? "drill" : "real"} | ${cell(inc.sample)} |`
      );
    }
  }
  lines.push("");

  lines.push("## Active bans");
  lines.push("");
  if (snapshot.bans.length === 0) {
    lines.push("None.");
  } else {
    lines.push("| Source IP | Reason | Offense # | Expires | Rejected since ban |");
    lines.push("|---|---|---|---|---|");
    for (const ban of snapshot.bans) {
      lines.push(
        `| ${cell(ban.ip)} | ${ban.reason} | ${ban.offense} | ${iso(ban.until)} | ${ban.rejected} |`
      );
    }
  }
  lines.push("");

  lines.push("## Recommendations");
  lines.push("");
  if (categories.length === 0) {
    lines.push("- No action required. Keep monitoring enabled.");
  } else {
    for (const [category] of categories) {
      lines.push(`- **${CATEGORY_LABELS[category]}:** ${RECOMMENDATIONS[category]}`);
    }
  }
  lines.push("");

  lines.push(`## Latest events (${Math.min(events.length, 25)} of ${events.length} retained)`);
  lines.push("");
  if (events.length === 0) {
    lines.push("None.");
  } else {
    lines.push("| Time | Source | Rule | Response | Request |");
    lines.push("|---|---|---|---|---|");
    for (const e of events.slice(0, 25)) {
      lines.push(
        `| ${iso(e.ts)} | ${cell(e.ip)} | ${e.ruleName} | ${e.action} | ${cell(`${e.method} ${e.path}`)} |`
      );
    }
  }
  lines.push("");
  return lines.join("\n");
}

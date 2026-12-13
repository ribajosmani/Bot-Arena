import { useEffect, useMemo, useState } from 'react';
import { Link } from 'wouter';
import { toast } from 'sonner';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { trpc } from '@/lib/trpc';
import { useDefenseSocket } from '@/hooks/useDefenseSocket';
import {
  CATEGORY_LABELS,
  DRILL_LABELS,
  DRILL_SCENARIOS,
  type DefenseAction,
  type DrillScenario,
  type ThreatCategory,
  type ThreatLevel,
  type ThreatSeverity,
} from '@shared/defense';

// Chart series colors, validated for the dark surface (CVD-safe pair).
const COLOR_ALLOWED = '#3987e5';
const COLOR_BLOCKED = '#e5484d';

const LEVEL_STYLE: Record<ThreatLevel, { label: string; icon: string; className: string }> = {
  low: { label: 'LOW', icon: '●', className: 'text-accent border-accent/50' },
  elevated: { label: 'ELEVATED', icon: '▲', className: 'text-yellow-400 border-yellow-400/60' },
  high: { label: 'HIGH', icon: '▲', className: 'text-orange-400 border-orange-400/60' },
  critical: { label: 'CRITICAL', icon: '■', className: 'text-red-400 border-red-400/70 animate-pulse' },
};

const ACTION_STYLE: Record<DefenseAction, { label: string; className: string }> = {
  observed: { label: '👁 OBSERVED', className: 'bg-yellow-400/15 text-yellow-300' },
  blocked: { label: '✋ BLOCKED', className: 'bg-orange-400/15 text-orange-300' },
  banned: { label: '⛔ BANNED', className: 'bg-red-500/20 text-red-300' },
};

const SEVERITY_STYLE: Record<ThreatSeverity, string> = {
  low: 'text-muted-foreground',
  medium: 'text-yellow-300',
  high: 'text-orange-300',
  critical: 'text-red-300',
};

function clock(ts: number) {
  return new Date(ts).toLocaleTimeString([], { hour12: false });
}

function remaining(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}

function DrillBadge() {
  return (
    <span className="text-[10px] px-1.5 py-0.5 rounded border border-muted-foreground/40 text-muted-foreground">
      DRILL
    </span>
  );
}

export default function Defense() {
  const { connected, snapshot: live, events, lastBan } = useDefenseSocket();
  const initial = trpc.defense.snapshot.useQuery(undefined, { refetchOnWindowFocus: false });
  const snapshot = live ?? initial.data ?? null;

  const utils = trpc.useUtils();
  const setMode = trpc.defense.setMode.useMutation();
  const unban = trpc.defense.unban.useMutation();
  const drill = trpc.defense.drill.useMutation();
  const [showTable, setShowTable] = useState(false);

  useEffect(() => {
    if (lastBan) {
      toast.error(`Banned ${lastBan.ip}`, { description: lastBan.reason });
    }
  }, [lastBan]);

  const chartData = useMemo(
    () =>
      (snapshot?.timeline ?? []).map(b => ({
        time: clock(b.t),
        Allowed: b.allowed,
        Blocked: b.blocked,
      })),
    [snapshot?.timeline]
  );

  const categories = useMemo(() => {
    const entries = Object.entries(snapshot?.categories ?? {}) as [ThreatCategory, number][];
    return entries.sort((a, b) => b[1] - a[1]);
  }, [snapshot?.categories]);
  const maxCategory = categories[0]?.[1] ?? 1;

  const startDrill = async (scenario: DrillScenario) => {
    try {
      const result = await drill.mutateAsync({ scenario });
      if (result.started) toast(`Drill started: ${DRILL_LABELS[scenario]}`);
      else toast.warning(result.message);
    } catch (error) {
      toast.error('Could not start drill', { description: (error as Error).message });
    }
  };

  const toggleMode = async () => {
    if (!snapshot) return;
    const mode = snapshot.mode === 'active' ? 'monitor' : 'active';
    try {
      await setMode.mutateAsync({ mode });
      toast(mode === 'active' ? 'Auto-defense enabled' : 'Monitor-only mode: attacks are logged, not blocked');
    } catch (error) {
      toast.error('Could not change mode', { description: (error as Error).message });
    }
  };

  const downloadReport = async () => {
    try {
      const { markdown } = await utils.defense.report.fetch(undefined, { staleTime: 0 });
      const url = URL.createObjectURL(new Blob([markdown], { type: 'text/markdown' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `shield-report-${new Date().toISOString().replace(/[:.]/g, '-')}.md`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      toast.error('Could not build report', { description: (error as Error).message });
    }
  };

  if (!snapshot) {
    return (
      <div className="min-h-screen bg-background text-foreground p-6">
        <div className="text-accent animate-pulse" data-testid="defense-loading">
          {initial.error ? `Shield console unavailable: ${initial.error.message}` : 'Connecting to Shield...'}
        </div>
      </div>
    );
  }

  const level = LEVEL_STYLE[snapshot.threatLevel];
  const { totals } = snapshot;

  return (
    <div className="min-h-screen bg-background text-foreground p-4 md:p-6" data-testid="defense-page">
      {/* Header */}
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl md:text-4xl font-bold glow-accent mb-2">SHIELD — CYBER DEFENSE</h1>
          <p className="text-muted-foreground text-sm">
            Automatic monitoring, defense and reporting •{' '}
            <span data-testid="connection">{connected ? '🟢 Live' : '🔴 Offline'}</span> •{' '}
            <Link href="/" className="text-accent underline">Bot Arena</Link>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div
            className={`px-3 py-2 rounded border font-bold text-sm ${level.className}`}
            data-testid="threat-level"
          >
            {level.icon} THREAT {level.label}
          </div>
          <button
            onClick={toggleMode}
            disabled={setMode.isPending}
            className={snapshot.mode === 'active' ? 'btn-cyberpunk' : 'btn-cyberpunk-outline'}
            data-testid="mode-toggle"
            title="Switch between auto-defense and monitor-only"
          >
            {snapshot.mode === 'active' ? '🛡 Auto-defense ON' : '👁 Monitor only'}
          </button>
          <button onClick={downloadReport} className="btn-cyberpunk-outline" data-testid="download-report">
            Report ↓
          </button>
        </div>
      </div>

      {/* Stat tiles */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-6">
        {[
          { label: 'Requests inspected', value: totals.requests, id: 'stat-requests' },
          { label: 'Allowed', value: totals.allowed, id: 'stat-allowed' },
          { label: 'Blocked', value: totals.blocked, id: 'stat-blocked' },
          { label: 'Threats detected', value: totals.threats, id: 'stat-threats' },
          { label: 'Active bans', value: snapshot.bans.length, id: 'stat-bans' },
        ].map(tile => (
          <div key={tile.id} className="stat-box">
            <div className="text-2xl md:text-3xl font-bold glow-neon" data-testid={tile.id}>
              {tile.value.toLocaleString()}
            </div>
            <div className="text-xs md:text-sm text-muted-foreground">{tile.label}</div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          {/* Traffic chart */}
          <section className="card-cyberpunk">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-lg font-bold">LIVE TRAFFIC — last 5 minutes</h2>
              <button
                onClick={() => setShowTable(v => !v)}
                className="text-xs text-muted-foreground underline"
              >
                {showTable ? 'Show chart' : 'Show as table'}
              </button>
            </div>
            {showTable ? (
              <div className="max-h-56 overflow-y-auto text-xs">
                <table className="w-full">
                  <thead className="text-muted-foreground text-left">
                    <tr><th>Time</th><th>Allowed</th><th>Blocked</th></tr>
                  </thead>
                  <tbody>
                    {chartData.filter(r => r.Allowed || r.Blocked).reverse().map(r => (
                      <tr key={r.time} className="border-t border-border">
                        <td>{r.time}</td><td>{r.Allowed}</td><td>{r.Blocked}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData} barCategoryGap={2}>
                    <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
                    <XAxis
                      dataKey="time"
                      tick={{ fill: '#a1a1aa', fontSize: 10 }}
                      interval={11}
                      tickLine={false}
                      axisLine={{ stroke: 'rgba(255,255,255,0.15)' }}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fill: '#a1a1aa', fontSize: 10 }}
                      tickLine={false}
                      axisLine={false}
                      width={36}
                    />
                    <Tooltip
                      cursor={{ fill: 'rgba(255,255,255,0.06)' }}
                      contentStyle={{ background: '#18181b', border: '1px solid #3f3f46', fontSize: 12 }}
                      labelStyle={{ color: '#e4e4e7' }}
                      itemStyle={{ color: '#e4e4e7' }}
                    />
                    <Legend
                      iconType="square"
                      wrapperStyle={{ fontSize: 12 }}
                      formatter={value => <span style={{ color: '#d4d4d8' }}>{value} requests / 5s</span>}
                    />
                    <Bar dataKey="Allowed" stackId="t" fill={COLOR_ALLOWED} stroke="#18181b" strokeWidth={1} isAnimationActive={false} />
                    <Bar dataKey="Blocked" stackId="t" fill={COLOR_BLOCKED} stroke="#18181b" strokeWidth={1} radius={[3, 3, 0, 0]} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </section>

          {/* Drill panel */}
          <section className="card-cyberpunk">
            <h2 className="text-lg font-bold mb-1">ATTACK DRILLS</h2>
            <p className="text-xs text-muted-foreground mb-3">
              Replays attack traffic through the live detection pipeline from reserved test addresses
              (203.0.113.x / 198.51.100.x). Drill events are tagged DRILL.
            </p>
            <div className="flex flex-wrap gap-2">
              {DRILL_SCENARIOS.map(scenario => (
                <button
                  key={scenario}
                  onClick={() => startDrill(scenario)}
                  disabled={drill.isPending}
                  className={`${scenario === 'full' ? 'btn-cyberpunk' : 'btn-cyberpunk-outline'} text-xs disabled:opacity-50`}
                  data-testid={`drill-${scenario}`}
                >
                  {DRILL_LABELS[scenario]}
                </button>
              ))}
            </div>
          </section>

          {/* Incidents */}
          <section className="card-cyberpunk">
            <h2 className="text-lg font-bold mb-3">INCIDENTS</h2>
            {snapshot.incidents.length === 0 ? (
              <div className="text-sm text-muted-foreground py-4 text-center">No incidents. All clear.</div>
            ) : (
              <div className="max-h-80 overflow-auto">
                <table className="w-full text-xs" data-testid="incidents">
                  <thead className="text-muted-foreground text-left sticky top-0 bg-card">
                    <tr>
                      <th className="py-1 pr-2">Last seen</th>
                      <th className="pr-2">Source</th>
                      <th className="pr-2">Attack</th>
                      <th className="pr-2">Severity</th>
                      <th className="pr-2">Hits</th>
                      <th className="pr-2">Response</th>
                    </tr>
                  </thead>
                  <tbody>
                    {snapshot.incidents.map(inc => (
                      <tr key={inc.id} className="border-t border-border align-top" title={inc.sample}>
                        <td className="py-1.5 pr-2 whitespace-nowrap">{clock(inc.lastSeen)}</td>
                        <td className="pr-2 whitespace-nowrap">
                          {inc.ip} {inc.synthetic && <DrillBadge />}
                        </td>
                        <td className="pr-2">{CATEGORY_LABELS[inc.category]}</td>
                        <td className={`pr-2 uppercase font-bold ${SEVERITY_STYLE[inc.severity]}`}>{inc.severity}</td>
                        <td className="pr-2">{inc.count}</td>
                        <td className="pr-2">
                          <span className={`px-1.5 py-0.5 rounded font-bold whitespace-nowrap ${ACTION_STYLE[inc.action].className}`}>
                            {ACTION_STYLE[inc.action].label}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Bans */}
          <section className="card-cyberpunk">
            <h2 className="text-lg font-bold mb-3">ACTIVE BANS</h2>
            {snapshot.bans.length === 0 ? (
              <div className="text-sm text-muted-foreground py-4 text-center">No sources are banned.</div>
            ) : (
              <div className="space-y-2" data-testid="bans">
                {snapshot.bans.map(ban => (
                  <div key={ban.ip} className="flex flex-wrap items-center justify-between gap-2 border-l-2 border-red-400 pl-3 py-1 text-xs">
                    <div>
                      <div className="font-bold text-sm">
                        {ban.ip} {ban.synthetic && <DrillBadge />}
                      </div>
                      <div className="text-muted-foreground">
                        {ban.reason} • offense #{ban.offense} • {ban.rejected} rejected • expires in{' '}
                        {remaining(ban.until - snapshot.now)}
                      </div>
                    </div>
                    <button
                      onClick={() => unban.mutate({ ip: ban.ip })}
                      className="btn-cyberpunk-outline text-xs px-2 py-1"
                    >
                      Unban
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Right column */}
        <div className="space-y-6">
          <section>
            <h2 className="text-lg font-bold glow-neon mb-3">LIVE THREAT FEED</h2>
            <div className="card-cyberpunk max-h-[28rem] overflow-y-auto" data-testid="feed">
              {events.length === 0 ? (
                <div className="text-sm text-muted-foreground py-6 text-center">
                  Monitoring… no threats detected yet.
                </div>
              ) : (
                <div className="space-y-3">
                  {events.slice(0, 60).map((event, index) => (
                    <div key={event.id} className={`battle-log-entry ${index === 0 ? 'battle-flash' : ''}`} data-testid="feed-item">
                      <div className="flex flex-wrap items-center gap-2 mb-1">
                        <span className={`text-xs font-bold px-2 py-0.5 rounded ${ACTION_STYLE[event.action].className}`}>
                          {ACTION_STYLE[event.action].label}
                        </span>
                        <span className="text-xs text-muted-foreground">{clock(event.ts)}</span>
                        {event.synthetic && <DrillBadge />}
                      </div>
                      <div className="text-xs">
                        <span className="font-bold">{event.ip}</span>
                        <span className="text-muted-foreground"> → </span>
                        <span>{event.ruleName}</span>
                      </div>
                      <div className="text-xs text-muted-foreground mt-1 break-all">
                        {event.method} {event.path} — <span className="opacity-80">{event.evidence}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          <section className="card-cyberpunk">
            <h2 className="text-lg font-bold mb-3">ATTACK TYPES</h2>
            {categories.length === 0 ? (
              <div className="text-sm text-muted-foreground py-2 text-center">Nothing detected.</div>
            ) : (
              <div className="space-y-2">
                {categories.map(([category, count]) => (
                  <div key={category} className="text-xs">
                    <div className="flex justify-between mb-1">
                      <span>{CATEGORY_LABELS[category]}</span>
                      <span className="font-bold">{count}</span>
                    </div>
                    <div className="h-1.5 bg-muted rounded">
                      <div
                        className="h-1.5 rounded"
                        style={{ width: `${Math.max(3, (count / maxCategory) * 100)}%`, background: COLOR_BLOCKED }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="card-cyberpunk">
            <h2 className="text-lg font-bold mb-3">TOP SOURCES</h2>
            {snapshot.topAttackers.length === 0 ? (
              <div className="text-sm text-muted-foreground py-2 text-center">None.</div>
            ) : (
              <div className="space-y-1.5 text-xs">
                {snapshot.topAttackers.map(a => (
                  <div key={a.ip} className="flex items-center justify-between gap-2">
                    <span className="truncate">
                      {a.ip} {a.synthetic && <DrillBadge />}
                    </span>
                    <span className="text-muted-foreground whitespace-nowrap">
                      {a.threats} hits • {a.banned ? <span className="text-red-300 font-bold">⛔ banned</span> : 'watching'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

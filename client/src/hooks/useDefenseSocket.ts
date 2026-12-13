import { useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import type { BanRecord, DefenseSnapshot, ThreatEvent } from '@shared/defense';

const MAX_FEED = 150;

/**
 * Live connection to the Shield defense channel: detections arrive as they
 * happen, status snapshots arrive every second.
 */
export function useDefenseSocket() {
  const [connected, setConnected] = useState(false);
  const [snapshot, setSnapshot] = useState<DefenseSnapshot | null>(null);
  const [events, setEvents] = useState<ThreatEvent[]>([]);
  const [lastBan, setLastBan] = useState<BanRecord | null>(null);

  useEffect(() => {
    const socket = io(`${window.location.origin}/defense`, {
      transports: ['websocket', 'polling'],
    });

    socket.on('connect', () => setConnected(true));
    socket.on('disconnect', () => setConnected(false));
    socket.on('snapshot', (data: DefenseSnapshot) => setSnapshot(data));
    socket.on('events', (batch: ThreatEvent[]) => {
      setEvents(prev => {
        const known = new Set(prev.map(e => e.id));
        const fresh = batch.filter(e => !known.has(e.id));
        return fresh.length ? [...fresh, ...prev].slice(0, MAX_FEED) : prev;
      });
    });
    socket.on('ban', (ban: BanRecord) => setLastBan(ban));

    return () => {
      socket.disconnect();
    };
  }, []);

  return { connected, snapshot, events, lastBan };
}

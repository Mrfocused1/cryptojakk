// Tells the game server this browser is here, what it is playing, and which solo games it finished: the figures on the
// admin page. With no server (a static host) it asks once and stays quiet; games never wait for any of this.
import { type Doing, MAX_REPORTS, type MatchReport, type StatGame } from '@shared/admin';
import { type Identity, getToken } from './identity';
import { readStore, writeStore } from './storage';

/** Multiplayer endpoint: VITE_WS_URL (e.g. wss://game.example.com/ws) or same-origin /ws. */
export function wsUrl(): string {
  const configured = (import.meta.env.VITE_WS_URL as string | undefined)?.trim();
  if (configured) return configured;
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  return `${proto}://${location.host}/ws`;
}

/** The same server's HTTP side. */
export const apiUrl = (path: string): string => wsUrl().replace(/^ws/, 'http').replace(/\/ws\/?$/, '') + `/api${path}`;

const BEAT_MS = 30_000;
const KEY = 'cj.unsent';
const MAX_WAITING = 500;

function waiting(): MatchReport[] {
  try {
    const x = JSON.parse(readStore(KEY) ?? '[]') as unknown;
    return Array.isArray(x) ? (x as MatchReport[]) : [];
  } catch {
    return [];
  }
}

let who: (() => { identity: Identity | null; doing: Doing }) | null = null;
let busy = false;
let noServer = false;

async function beat(): Promise<void> {
  if (!who || busy || noServer) return;
  busy = true;
  let more = false;
  try {
    const { identity, doing } = who();
    const matches = waiting().slice(0, MAX_REPORTS);
    const res = await fetch(apiUrl('/beat'), {
      method: 'POST',
      body: JSON.stringify({ token: getToken(), name: identity?.name, avatar: identity?.avatar, doing, matches }),
      signal: AbortSignal.timeout(10_000),
    });
    const isApi = res.headers.get('content-type')?.includes('json');
    if (res.ok && isApi) {
      const sent = new Set(matches.map((m) => m.id));
      const left = waiting().filter((m) => !sent.has(m.id));
      if (matches.length) writeStore(KEY, JSON.stringify(left));
      more = left.length > 0;
    } else if (!isApi && res.status < 500) noServer = true;
  } catch {
    /* offline: the next beat tries again */
  } finally {
    busy = false;
  }
  if (more) void beat();
}

export function reportMatch(game: StatGame, id: string): void {
  writeStore(KEY, JSON.stringify([...waiting(), { id, game, at: Date.now() }].slice(-MAX_WAITING)));
  void beat();
}

export function startTelemetry(read: NonNullable<typeof who>): void {
  who = read;
  const ifSeen = () => {
    if (document.visibilityState === 'visible') void beat();
  };
  ifSeen();
  setInterval(ifSeen, BEAT_MS);
  document.addEventListener('visibilitychange', ifSeen);
}
